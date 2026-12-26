"""Coding sessions end-to-end through the real runner/permission/usage code, with a fake Claude client."""

import asyncio
import uuid

import pytest
from sqlalchemy import select

from app.models import ApprovalRequest, AuditLog, RuntimeInstance, UsageRecord
from tests.conftest import wait_for

pytestmark = pytest.mark.integration


async def _session(client, user, project, **body):
    r = await client.post("/sessions", json={"project_id": project["id"], **body}, headers=user["headers"])
    assert r.status_code == 201, r.text
    return r.json()


async def _events(client, user, sid, after=0):
    r = await client.get(f"/sessions/{sid}/events", params={"after_sequence": after}, headers=user["headers"])
    assert r.status_code == 200
    return r.json()


async def _status(client, user, sid):
    return (await client.get(f"/sessions/{sid}", headers=user["headers"])).json()["status"]


async def test_message_streams_events_and_records_usage(client, api, container, fake_factory):
    u = await api.create_user("chat")
    p = await api.project(u)
    s = await _session(client, u, p, title="First")
    assert s["status"] == "CREATED" and s["model"] == container.settings.claude_default_model

    r = await client.post(f"/sessions/{s['id']}/messages", json={"content": "hello there"}, headers=u["headers"])
    assert r.status_code == 202

    async def completed():
        return any(e["type"] == "session_completed" for e in await _events(client, u, s["id"]))

    await wait_for(completed)
    await wait_for(lambda: _settled(client, u, s["id"]))
    events = await _events(client, u, s["id"])
    seqs = [e["sequence"] for e in events]
    assert seqs == list(range(1, len(seqs) + 1)), "sequences are gap-free and ordered"
    types = [e["type"] for e in events]
    for expected in ("user_message", "session_status", "system", "assistant_message", "session_completed", "usage"):
        assert expected in types
    assert "text_delta" not in types, "deltas are ephemeral"
    assistant = next(e for e in events if e["type"] == "assistant_message")
    assert assistant["data"]["content"] == "Echo: hello there"
    # Replay after a sequence.
    assert [e["sequence"] for e in await _events(client, u, s["id"], after=seqs[-2])] == [seqs[-1]]

    detail = (await client.get(f"/sessions/{s['id']}", headers=u["headers"])).json()
    assert detail["status"] == "COMPLETED" and detail["turn_count"] == 1
    assert detail["total_input_tokens"] == 100 and detail["total_output_tokens"] == 20

    async with container.database.session() as db:
        rec = (await db.scalars(select(UsageRecord).where(UsageRecord.session_id == uuid.UUID(s["id"])))).one()
        assert rec.cost_source == "CLAUDE_CODE_ESTIMATE" and rec.provider_cost_usd is None
        assert rec.cache_read_tokens == 5 and rec.cache_creation_tokens == 7
        inst = (await db.scalars(select(RuntimeInstance).where(RuntimeInstance.session_id == uuid.UUID(s["id"])))).one()
        assert inst.kind == "AGENT" and inst.status == "RUNNING"
        audit = await db.scalar(select(AuditLog).where(AuditLog.action == "session.message"))
        assert "hello" not in str(audit.details), "prompt contents never stored in audit logs"

    usage = (await client.get("/usage/me", headers=u["headers"])).json()
    assert usage["month_to_date"]["input_tokens"] == 100 and usage["budget"]["exceeded"] is False
    hist = (await client.get("/usage/history", headers=u["headers"])).json()
    assert hist["total"] == 1 and hist["items"][0]["model"] == "claude-sonnet-5-5"

    # Second turn reuses the same live Claude Code client and conversation.
    await client.post(f"/sessions/{s['id']}/messages", json={"content": "again"}, headers=u["headers"])
    await wait_for(lambda: _turns(client, u, s["id"], 2))
    assert len(fake_factory.created) == 1
    opts = fake_factory.options[0]
    assert opts.permission_mode == "default" and str(opts.launch.cwd).endswith("demo")
    assert opts.launch.env["ANTHROPIC_BASE_URL"] == "http://gateway.invalid"


async def _settled(client, u, sid):
    return await _status(client, u, sid) in ("COMPLETED", "FAILED")


async def _turns(client, u, sid, n):
    return (await client.get(f"/sessions/{sid}", headers=u["headers"])).json()["turn_count"] >= n


async def test_initial_prompt_on_create(client, api):
    u = await api.create_user("init")
    p = await api.project(u)
    s = await _session(client, u, p, initial_prompt="Summarise the repo\nmore text")
    assert s["title"] == "Summarise the repo"
    await wait_for(lambda: _turns(client, u, s["id"], 1))


async def test_write_is_auto_approved_and_bash_requires_approval(client, api, container):
    u = await api.create_user("approver")
    p = await api.project(u)
    s = await _session(client, u, p)
    await client.post(f"/sessions/{s['id']}/messages", json={"content": "write src/new.py print('hi')"},
                      headers=u["headers"])
    await wait_for(lambda: _turns(client, u, s["id"], 1))
    f = await client.get("/files/content", params={"project_id": p["id"], "path": "src/new.py"}, headers=u["headers"])
    assert f.json()["content"] == "print('hi')"
    assert (await client.get(f"/sessions/{s['id']}/approvals", headers=u["headers"])).json() == []

    await client.post(f"/sessions/{s['id']}/messages", json={"content": "bash python deploy.py"},
                      headers=u["headers"])

    async def pending():
        r = await client.get(f"/sessions/{s['id']}/approvals", params={"status": "PENDING"}, headers=u["headers"])
        return r.json()

    approvals = await wait_for(pending)
    assert approvals[0]["tool_name"] == "Bash"
    assert await _status(client, u, s["id"]) == "WAITING_FOR_APPROVAL"
    # Sending another prompt while waiting is refused.
    busy = await client.post(f"/sessions/{s['id']}/messages", json={"content": "x"}, headers=u["headers"])
    assert busy.status_code == 409 and busy.json()["error"]["code"] == "APPROVAL_PENDING"

    r = await client.post(f"/sessions/{s['id']}/approvals/{approvals[0]['id']}", json={"decision": "approve"},
                          headers=u["headers"])
    assert r.status_code == 200 and r.json()["status"] == "APPROVED"
    again = await client.post(f"/sessions/{s['id']}/approvals/{approvals[0]['id']}", json={"decision": "deny"},
                              headers=u["headers"])
    assert again.status_code == 409
    await wait_for(lambda: _turns(client, u, s["id"], 2))
    types = [e["type"] for e in await _events(client, u, s["id"])]
    for t in ("permission_request", "permission_resolved", "tool_call", "tool_result"):
        assert t in types


async def test_denied_approval_blocks_tool(client, api):
    u = await api.create_user("denier")
    p = await api.project(u)
    s = await _session(client, u, p)
    await client.post(f"/sessions/{s['id']}/messages", json={"content": "bash python deploy.py"}, headers=u["headers"])

    async def pending():
        return (await client.get(f"/sessions/{s['id']}/approvals", params={"status": "PENDING"},
                                 headers=u["headers"])).json()

    a = (await wait_for(pending))[0]
    await client.post(f"/sessions/{s['id']}/approvals/{a['id']}", json={"decision": "deny", "message": "no"},
                      headers=u["headers"])
    await wait_for(lambda: _turns(client, u, s["id"], 1))
    results = [e for e in await _events(client, u, s["id"]) if e["type"] == "tool_result"]
    assert results[0]["data"]["is_error"] is True and results[0]["data"]["content"] == "no"


async def test_accept_edits_and_policy_denials(client, api):
    u = await api.create_user("auto")
    p = await api.project(u)
    s = await _session(client, u, p, permission_mode="acceptEdits")
    await client.post(f"/sessions/{s['id']}/messages", json={"content": "write a.txt auto"}, headers=u["headers"])
    await wait_for(lambda: _turns(client, u, s["id"], 1))
    assert (await client.get(f"/sessions/{s['id']}/approvals", headers=u["headers"])).json() == []

    # Reading outside the project and blocked commands are denied without asking anyone.
    await client.post(f"/sessions/{s['id']}/messages", json={"content": "read C:\\Windows\\win.ini"},
                      headers=u["headers"])
    await wait_for(lambda: _turns(client, u, s["id"], 2))
    await client.post(f"/sessions/{s['id']}/messages", json={"content": "bash format c:"}, headers=u["headers"])
    await wait_for(lambda: _turns(client, u, s["id"], 3))
    results = [e["data"] for e in await _events(client, u, s["id"]) if e["type"] == "tool_result"]
    assert results[1]["is_error"] and "outside the project" in results[1]["content"]
    assert results[2]["is_error"] and "Blocked by V Ai policy" in results[2]["content"]
    assert (await client.get(f"/sessions/{s['id']}/approvals", headers=u["headers"])).json() == []


async def test_destructive_command_never_auto_approved(client, api):
    u = await api.create_user("destroy")
    p = await api.project(u)
    s = await _session(client, u, p, permission_mode="acceptEdits")
    await client.post(f"/sessions/{s['id']}/messages", json={"content": "bash rm -rf build"}, headers=u["headers"])

    async def pending():
        return (await client.get(f"/sessions/{s['id']}/approvals", params={"status": "PENDING"},
                                 headers=u["headers"])).json()

    a = (await wait_for(pending))[0]
    assert a["risk_level"] == "high"
    await client.post(f"/sessions/{s['id']}/approvals/{a['id']}", json={"decision": "deny"}, headers=u["headers"])


async def test_stop_resume_and_failure(client, api, container, fake_factory):
    u = await api.create_user("stopper")
    p = await api.project(u)
    s = await _session(client, u, p)
    await client.post(f"/sessions/{s['id']}/messages", json={"content": "slow 10"}, headers=u["headers"])
    await wait_for(lambda: _is(client, u, s["id"], "RUNNING"))
    r = await client.post(f"/sessions/{s['id']}/stop", headers=u["headers"])
    assert r.json()["status"] == "STOPPED"
    await wait_for(lambda: _no_runner(container, s["id"]))
    assert await _status(client, u, s["id"]) == "STOPPED"
    refused = await client.post(f"/sessions/{s['id']}/messages", json={"content": "x"}, headers=u["headers"])
    assert refused.status_code == 409 and refused.json()["error"]["code"] == "SESSION_STOPPED"

    resumed = await client.post(f"/sessions/{s['id']}/resume", headers=u["headers"])
    assert resumed.status_code in (200, 409)  # 409 NOT_RESUMABLE: the fake client writes no transcript
    if resumed.status_code == 409:
        assert resumed.json()["error"]["code"] == "NOT_RESUMABLE"


async def _is(client, u, sid, status):
    return await _status(client, u, sid) == status


async def _no_runner(container, sid):
    return not container.runtime_service.is_local(uuid.UUID(sid))


async def test_resume_uses_sdk_session_id(client, api, container, fake_factory, monkeypatch):
    from app.claude import sessions as sessions_mod

    u = await api.create_user("resumer")
    p = await api.project(u)
    s = await _session(client, u, p)
    await client.post(f"/sessions/{s['id']}/messages", json={"content": "hi"}, headers=u["headers"])
    await wait_for(lambda: _turns(client, u, s["id"], 1))
    sdk_id = fake_factory.created[0].sdk_session_id
    await client.post(f"/sessions/{s['id']}/stop", headers=u["headers"])
    await wait_for(lambda: _no_runner(container, s["id"]))
    monkeypatch.setattr(sessions_mod.ClaudeAgentService, "resumable", lambda self, session: True)
    r = await client.post(f"/sessions/{s['id']}/resume", headers=u["headers"])
    assert r.status_code == 200 and r.json()["status"] == "COMPLETED"
    await client.post(f"/sessions/{s['id']}/messages", json={"content": "continue"}, headers=u["headers"])
    await wait_for(lambda: _turns(client, u, s["id"], 2))
    assert fake_factory.options[-1].resume_session_id == sdk_id


async def test_failed_turn_marks_failed(client, api):
    u = await api.create_user("failer")
    p = await api.project(u)
    s = await _session(client, u, p)
    await client.post(f"/sessions/{s['id']}/messages", json={"content": "fail"}, headers=u["headers"])
    await wait_for(lambda: _is(client, u, s["id"], "FAILED"))


async def test_session_ownership(client, api):
    owner = await api.create_user("owner")
    other = await api.create_user("intruder")
    p = await api.project(owner)
    s = await _session(client, owner, p)
    for method, url, body in [
        ("get", f"/sessions/{s['id']}", None), ("get", f"/sessions/{s['id']}/events", None),
        ("post", f"/sessions/{s['id']}/messages", {"content": "hi"}), ("post", f"/sessions/{s['id']}/stop", None),
        ("post", f"/sessions/{s['id']}/resume", None), ("get", f"/sessions/{s['id']}/approvals", None),
        ("post", f"/sessions/{s['id']}/approvals/{uuid.uuid4()}", {"decision": "approve"}),
    ]:
        r = await getattr(client, method)(url, headers=other["headers"], **({"json": body} if body else {}))
        assert r.status_code == 404, (url, r.status_code)
    # Creating a session on someone else's project is refused too.
    r = await client.post("/sessions", json={"project_id": p["id"]}, headers=other["headers"])
    assert r.status_code == 404
    assert (await client.get("/sessions", headers=other["headers"])).json()["total"] == 0


async def test_switching_the_model_counts_from_the_next_message(client, api, container):
    u = await api.create_user("switcher")
    s = await _session(client, u, await api.project(u))
    url = f"/sessions/{s['id']}"

    async def say(text: str, turns: int) -> None:
        sent = await client.post(f"{url}/messages", json={"content": text}, headers=u["headers"])
        assert sent.status_code == 202
        for _ in range(100):
            now = (await client.get(url, headers=u["headers"])).json()
            if now["turn_count"] == turns and now["status"] == "COMPLETED":
                return
            await asyncio.sleep(0.05)
        raise AssertionError(now)

    await say("hi", 1)
    claude = container.runtime_service.deps.client_factory.created[-1]
    assert claude.model == "claude-sonnet-5-5"
    assert (await client.patch(url, json={"model": "gpt-4"}, headers=u["headers"])).status_code == 422
    switched = await client.patch(url, json={"model": "claude-opus-5-5"}, headers=u["headers"])
    assert switched.json()["model"] == "claude-opus-5-5"
    assert claude.model == "claude-sonnet-5-5"  # nothing changes until the next message
    await say("again", 2)
    assert claude.model == "claude-opus-5-5"
    assert (await client.patch(url, json={"model": None}, headers=u["headers"])).json()["model"] == "claude-opus-5-5"


async def test_budget_and_model_validation(client, api):
    admin = await api.create_user("budgetadm", roles=["SUPER_ADMIN"])
    u = await api.create_user("broke")
    await client.patch(f"/users/{u['id']}", json={"monthly_budget_usd": 0}, headers=admin["headers"])
    p = await api.project(u)
    bad = await client.post("/sessions", json={"project_id": p["id"], "model": "gpt-4"}, headers=u["headers"])
    assert bad.status_code == 422
    bypass = await client.post("/sessions", json={"project_id": p["id"], "permission_mode": "bypassPermissions"},
                               headers=u["headers"])
    assert bypass.status_code == 422
    s = await _session(client, u, p)
    r = await client.post(f"/sessions/{s['id']}/messages", json={"content": "hi"}, headers=u["headers"])
    assert r.status_code == 429 and r.json()["error"]["code"] == "BUDGET_EXCEEDED"


async def test_runtime_isolation_requirement(client, api, container, monkeypatch):
    u = await api.create_user("isolated")
    p = await api.project(u)
    s = await _session(client, u, p)
    monkeypatch.setattr(container.settings, "runtime_require_isolation", True)
    r = await client.post(f"/sessions/{s['id']}/messages", json={"content": "hi"}, headers=u["headers"])
    assert r.status_code == 503 and r.json()["error"]["code"] == "RUNTIME_ISOLATION_REQUIRED"


async def test_approval_timeout_denies(client, api, container, monkeypatch):
    monkeypatch.setattr(container.permissions, "timeout", 1)
    u = await api.create_user("timeout")
    p = await api.project(u)
    s = await _session(client, u, p)
    await client.post(f"/sessions/{s['id']}/messages", json={"content": "write x.txt y"}, headers=u["headers"])
    await wait_for(lambda: _turns(client, u, s["id"], 1))
    async with container.database.session() as db:
        a = (await db.scalars(select(ApprovalRequest).where(ApprovalRequest.session_id == uuid.UUID(s["id"])))).one()
        assert a.status == "EXPIRED"


async def test_message_with_attachment(client, api, container, fake_factory):
    u = await api.create_user("attacher")
    p = await api.project(u)
    s = await _session(client, u, p)
    up = await client.post("/files/upload", data={"project_id": p["id"], "directory": ".laconic/attachments/one"},
                           files={"file": ("photo.png", b"png", "image/png")}, headers=u["headers"])
    assert up.status_code == 201, up.text
    path = up.json()["path"]

    outside = await client.post(f"/sessions/{s['id']}/messages", json={"attachments": ["../x"]}, headers=u["headers"])
    assert outside.status_code >= 400

    r = await client.post(f"/sessions/{s['id']}/messages", json={"attachments": [path]}, headers=u["headers"])
    assert r.status_code == 202, r.text
    await wait_for(lambda: _turns(client, u, s["id"], 1))
    sent = next(e for e in await _events(client, u, s["id"]) if e["type"] == "user_message")
    assert sent["data"]["content"] == ""
    assert sent["data"]["attachments"] == [{"path": path, "name": "photo.png", "size": 3}]
    assert path in fake_factory.prompts[-1]


async def test_deleting_a_chat_or_project_keeps_its_usage(client, api, container):
    u = await api.create_user("softdel")
    admin = await api.create_user("softadmin", roles=["SUPER_ADMIN"])
    p = await api.project(u)
    chats = [await _session(client, u, p, title=t, initial_prompt="hello") for t in ("One", "Two")]
    for s in chats:
        await wait_for(lambda s=s: _turns(client, u, s["id"], 1))
        await client.post(f"/sessions/{s['id']}/stop", headers=u["headers"])
        await wait_for(lambda s=s: _no_runner(container, s["id"]))
    one, two = (s["id"] for s in chats)

    async def listed():
        rows = (await client.get("/sessions", headers=u["headers"])).json()["items"]
        seen = (await client.get(f"/admin/users/{u['id']}/sessions", headers=admin["headers"])).json()["items"]
        assert [r["id"] for r in rows] == [r["id"] for r in seen]
        return {r["id"] for r in rows}

    async def linked():
        async with container.database.session() as db:
            return {str(x) for x in (await db.scalars(select(UsageRecord.session_id))).all()}

    assert await listed() == {one, two}
    assert (await client.delete(f"/sessions/{one}", headers=u["headers"])).status_code == 204
    assert await listed() == {two}
    for method, path in (("GET", ""), ("GET", "/events"), ("DELETE", ""), ("POST", "/resume")):
        assert (await client.request(method, f"/sessions/{one}{path}", headers=u["headers"])).status_code == 404
    assert (await client.get(f"/admin/users/{u['id']}/sessions/{one}/events", headers=admin["headers"])).status_code == 404
    assert await linked() == {one, two}

    assert (await client.delete(f"/projects/{p['id']}", headers=u["headers"])).status_code == 204
    assert await listed() == set()
    assert (await client.get(f"/projects/{p['id']}", headers=u["headers"])).status_code == 404
    assert (await client.get("/projects", headers=u["headers"])).json()["total"] == 0
    assert await linked() == {one, two}
    activity = (await client.get(f"/admin/users/{u['id']}/activity", headers=admin["headers"])).json()
    assert (activity["project_count"], activity["session_count"]) == (0, 0)
    assert float(activity["estimated_cost_usd"]) == 0.0246, "spent money still counts"
    assert (await api.project(u))["slug"] == p["slug"], "the project name can be used again"
