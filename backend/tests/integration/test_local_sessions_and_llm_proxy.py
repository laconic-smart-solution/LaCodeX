"""Integration tests for local ('On this computer') sessions, device tokens, eligibility, and LLM streaming proxy."""

from __future__ import annotations

import asyncio
import json
import logging
import uuid
from datetime import UTC, datetime, timedelta

import httpx
import pytest
from pydantic import SecretStr
from sqlalchemy import select, update

from app.core.container import Container
from app.core.redis import InMemoryBroker
from app.devices.service import hash_device_token
from app.litellm.gateway import StaticGateway
from app.main import create_app
from app.models import CodingSession, DeviceToken, SessionEvent, UsageRecord, User
from app.models.enums import ClaudeEligibilityStatus, SessionStatus
from app.security.lcn_keys import hash_lcn_key
from app.security.secrets import InMemorySecretStore
from tests.conftest import TABLES
from tests.fakes import FakeAgentClientFactory


def _make_upstream_transport(recorder: dict) -> httpx.MockTransport:
    async def handler(request: httpx.Request) -> httpx.Response:
        recorder["last_request"] = {
            "method": request.method,
            "path": request.url.path,
            "headers": dict(request.headers),
            "body": json.loads(request.content.decode("utf-8")) if request.content else None,
        }
        mode = recorder.get("mode", "ok")
        if mode == "timeout":
            raise httpx.ReadTimeout("upstream timed out", request=request)
        if mode == "upstream_error":
            return httpx.Response(
                502,
                json={"type": "error", "error": {"type": "api_error", "message": "upstream broke sk-ant-secret1234567890"}},
            )
        if request.url.path == "/v1/messages/count_tokens":
            return httpx.Response(200, json={"input_tokens": 42})

        body = json.loads(request.content.decode("utf-8"))
        if body.get("stream"):
            events = [
                'event: message_start\ndata: {"type":"message_start","message":{"id":"msg_1","usage":{"input_tokens":15,"output_tokens":0}}}\n\n',
                'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hello from proxy"}}\n\n',
                'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":7}}\n\n',
                'event: message_stop\ndata: {"type":"message_stop"}\n\n',
            ]

            async def stream_gen():
                for chunk in events:
                    if recorder.get("delay"):
                        await asyncio.sleep(recorder["delay"])
                    yield chunk.encode("utf-8")

            return httpx.Response(
                200,
                headers={"content-type": "text/event-stream"},
                stream=httpx.AsyncByteStream if False else None,
                content=stream_gen(),
            )

        return httpx.Response(
            200,
            json={
                "id": "msg_sync",
                "type": "message",
                "role": "assistant",
                "content": [{"type": "text", "text": "Sync ok"}],
                "usage": {"input_tokens": 11, "output_tokens": 5},
            },
        )

    return httpx.MockTransport(handler)


@pytest.fixture
async def proxy_env(base_settings, migrated):
    from sqlalchemy import text

    recorder: dict = {}
    settings = base_settings.model_copy(
        update={
            "litellm_master_key": SecretStr("sk-litellm-master-secret-0123456789"),
            "llm_proxy_max_body_bytes": 4096,
            "llm_proxy_rate_limit_per_minute": 50,
            "llm_proxy_max_concurrent_per_user": 2,
        }
    )
    container = Container.build(
        settings,
        broker=InMemoryBroker(),
        gateway=StaticGateway(base_url="http://litellm.test", token="vk-user-secret-999"),
        client_factory=FakeAgentClientFactory(),
        secrets=InMemorySecretStore(),
        llm_transport=_make_upstream_transport(recorder),
    )
    async with container.database.engine.begin() as conn:
        await conn.execute(text(f"TRUNCATE {', '.join(TABLES)} CASCADE"))
    await container.startup(sweeper=False)
    app = create_app(settings, container, run_sweeper=False)
    app.state.container = container

    transport = httpx.ASGITransport(app=app, client=("127.0.0.1", 5555))
    async with httpx.AsyncClient(transport=transport, base_url="http://test/api/v1") as client:
        yield container, client, recorder

    await container.shutdown()


async def _seed_user(
    container: Container,
    username: str,
    *,
    roles: list[str] | None = None,
    eligible: ClaudeEligibilityStatus = ClaudeEligibilityStatus.APPROVED,
    active: bool = True,
) -> tuple[User, dict[str, str]]:
    from app.models.enums import RoleName
    from app.schemas.users import UserCreate
    from app.security.auth import DevTokenAuthProvider
    from app.users.service import UserService
    from app.workspaces.service import WorkspaceService

    async with container.database.session() as db:
        us = UserService(db, WorkspaceService(db, container.runtime, container.settings))
        u = await us.create(
            UserCreate(
                employee_id=f"emp-{username}",
                username=username,
                email=f"{username}@example.com",
                display_name=username.title(),
                roles=[RoleName(r) for r in (roles or ["DEVELOPER"])],
                claude_access_eligible=eligible,
            ),
            actor_id=None,
        )
        if not active:
            u.is_active = False
        await db.flush()
        user_id = u.id
        db.expunge_all()
    assert isinstance(container.auth, DevTokenAuthProvider)
    tok, _ = container.auth.issue(str(user_id))
    return u, {"Authorization": f"Bearer {tok}"}


@pytest.mark.asyncio
async def test_local_session_device_token_and_streaming_proxy(proxy_env, caplog):
    container, client, recorder = proxy_env
    user, headers = await _seed_user(container, "alice", eligible=ClaudeEligibilityStatus.APPROVED)

    # Register device
    r = await client.post(
        "/devices",
        headers=headers,
        json={"name": "Alice Laptop", "platform": "win32", "fingerprint": "fp-alice-laptop-001", "app_version": "0.3.0"},
    )
    assert r.status_code == 201, r.text
    device_id = r.json()["id"]

    # Re-registering the same fingerprint updates metadata and returns 201 without MissingGreenlet
    r_reuse = await client.post(
        "/devices",
        headers=headers,
        json={"name": "Alice Laptop", "platform": "win32", "fingerprint": "fp-alice-laptop-001", "app_version": "0.3.1"},
    )
    assert r_reuse.status_code == 201, r_reuse.text
    assert r_reuse.json()["id"] == device_id
    assert r_reuse.json()["updated_at"] is not None

    # Create local session ("On this computer") without requiring a server project_id
    r = await client.post(
        "/sessions",
        headers=headers,
        json={
            "location": "local",
            "local_folder": r"D:\Projects\demo",
            "device_id": device_id,
            "model": "claude-sonnet-5-5",
            "permission_mode": "default",
        },
    )
    assert r.status_code == 201, r.text
    session = r.json()
    assert session["location"] == "local"
    assert session["local_folder"] == r"D:\Projects\demo"
    assert session["project_id"] is None
    session_id = session["id"]

    # Server runner must refuse local sessions and sweeper must leave them untouched
    r = await client.post(f"/sessions/{session_id}/messages", headers=headers, json={"content": "hi"})
    assert r.status_code == 409
    assert r.json()["error"]["code"] == "LOCAL_SESSION_RUNS_ON_DEVICE"
    await container.runtime_service.sweep()

    # Issue short-lived opaque device token; DB stores only hash
    r = await client.post(f"/sessions/{session_id}/device-token", headers=headers, json={"device_id": device_id})
    assert r.status_code == 201, r.text
    tok_data = r.json()
    raw_token = tok_data["token"]
    assert raw_token.startswith("lac_dev_")
    assert tok_data["llm_base_url"].endswith("/api/v1/llm")

    async with container.database.session() as db:
        row = await db.scalar(select(DeviceToken).where(DeviceToken.session_id == uuid.UUID(session_id)))
        assert row is not None
        assert row.token_hash == hash_device_token(raw_token)
        assert raw_token not in row.token_hash

    # Valid streaming request through FastAPI LLM proxy -> LiteLLM
    with caplog.at_level(logging.DEBUG):
        r = await client.post(
            "/llm/v1/messages",
            headers={"Authorization": f"Bearer {raw_token}", "anthropic-version": "2023-06-01"},
            json={
                "model": "claude-sonnet-5-5",
                "max_tokens": 64,
                "stream": True,
                "messages": [{"role": "user", "content": "hi"}],
            },
        )
    assert r.status_code == 200, r.text
    assert "text/event-stream" in r.headers["content-type"]
    assert "Hello from proxy" in r.text
    assert "event: message_stop" in r.text
    # Upstream received the server-side LiteLLM virtual key, never the device token
    assert recorder["last_request"]["headers"]["authorization"] == "Bearer vk-user-secret-999"
    # Secrets never appear in logs
    log_blob = "\n".join(rec.getMessage() for rec in caplog.records)
    assert raw_token not in log_blob
    assert "vk-user-secret-999" not in log_blob

    # Usage recorded in DB
    async with container.database.session() as db:
        usage_rows = (await db.scalars(select(UsageRecord).where(UsageRecord.user_id == user.id))).all()
        assert len(usage_rows) >= 1
        assert usage_rows[0].input_tokens == 15
        assert usage_rows[0].output_tokens == 7

    # count_tokens endpoint works too
    r = await client.post(
        "/llm/v1/messages/count_tokens",
        headers={"x-api-key": raw_token},
        json={"model": "claude-haiku-5-5", "messages": [{"role": "user", "content": "count me"}]},
    )
    assert r.status_code == 200
    assert r.json()["input_tokens"] == 42

    # Batch local event upload with idempotency, redaction, and shell-output omission
    r = await client.post(
        f"/sessions/{session_id}/events",
        headers=headers,
        json={
            "events": [
                {"client_event_id": "c1", "type": "user_message", "data": {"content": "Check my code"}},
                {
                    "client_event_id": "c2",
                    "type": "tool_result",
                    "data": {"tool_use_id": "t1", "name": "Bash", "content": "secret sk-ant-1234567890abcdef"},
                },
            ]
        },
    )
    assert r.status_code == 202, r.text
    assert r.json()["accepted"] == 2
    assert r.json()["skipped_duplicates"] == 0

    # Re-sending same client_event_ids is idempotent
    r = await client.post(
        f"/sessions/{session_id}/events",
        headers=headers,
        json={"events": [{"client_event_id": "c1", "type": "user_message", "data": {"content": "Check my code"}}]},
    )
    assert r.status_code == 202
    assert r.json()["accepted"] == 0
    assert r.json()["skipped_duplicates"] == 1

    async with container.database.session() as db:
        evs = (
            await db.scalars(
                select(SessionEvent)
                .where(SessionEvent.session_id == uuid.UUID(session_id))
                .order_by(SessionEvent.sequence)
            )
        ).all()
        assert len(evs) == 2
        assert evs[1].data["output_omitted"] is True
        assert "sk-ant-" not in json.dumps(evs[1].data)


@pytest.mark.asyncio
async def test_llm_proxy_security_and_compliance_rejections(proxy_env):
    container, client, recorder = proxy_env

    # 1. Pending eligibility user cannot create local session or get device token
    _, pending_h = await _seed_user(container, "pending_u", eligible=ClaudeEligibilityStatus.PENDING)
    dev_p = (
        await client.post(
            "/devices",
            headers=pending_h,
            json={"name": "P", "platform": "win32", "fingerprint": "fp-pending-001"},
        )
    ).json()["id"]
    r = await client.post(
        "/sessions",
        headers=pending_h,
        json={"location": "local", "local_folder": r"D:\p", "device_id": dev_p},
    )
    assert r.status_code == 403
    assert r.json()["error"]["code"] == "CLAUDE_ACCESS_NOT_ENABLED"
    assert "not enabled" in r.json()["error"]["message"].lower()

    # 2. Denied eligibility user rejected
    _, denied_h = await _seed_user(container, "denied_u", eligible=ClaudeEligibilityStatus.DENIED)
    dev_d = (
        await client.post(
            "/devices",
            headers=denied_h,
            json={"name": "D", "platform": "win32", "fingerprint": "fp-denied-001"},
        )
    ).json()["id"]
    r = await client.post(
        "/sessions",
        headers=denied_h,
        json={"location": "local", "local_folder": r"D:\d", "device_id": dev_d},
    )
    assert r.status_code == 403
    assert r.json()["error"]["code"] == "CLAUDE_ACCESS_NOT_ENABLED"

    # 3. Role without local:sessions (AUDITOR) rejected
    _, audit_h = await _seed_user(
        container, "auditor_u", roles=["AUDITOR"], eligible=ClaudeEligibilityStatus.APPROVED
    )
    dev_a = (
        await client.post(
            "/devices",
            headers=audit_h,
            json={"name": "A", "platform": "win32", "fingerprint": "fp-auditor-001"},
        )
    ).json()["id"]
    r = await client.post(
        "/sessions",
        headers=audit_h,
        json={"location": "local", "local_folder": r"D:\a", "device_id": dev_a},
    )
    assert r.status_code == 403
    assert r.json()["error"]["code"] == "LOCAL_SESSIONS_DISABLED"

    # 4. Approved user for token edge cases
    u_ok, ok_h = await _seed_user(container, "bob", eligible=ClaudeEligibilityStatus.APPROVED)
    dev_ok = (
        await client.post(
            "/devices",
            headers=ok_h,
            json={"name": "Bob PC", "platform": "darwin", "fingerprint": "fp-bob-001"},
        )
    ).json()["id"]
    sess_ok = (
        await client.post(
            "/sessions",
            headers=ok_h,
            json={"location": "local", "local_folder": "/Users/bob/proj", "device_id": dev_ok},
        )
    ).json()["id"]
    tok = (
        await client.post(f"/sessions/{sess_ok}/device-token", headers=ok_h, json={"device_id": dev_ok})
    ).json()["token"]

    # Master key is NEVER accepted on LLM proxy
    r = await client.post(
        "/llm/v1/messages",
        headers={"Authorization": "Bearer sk-litellm-master-secret-0123456789"},
        json={"model": "claude-sonnet-5-5", "messages": []},
    )
    assert r.status_code == 401

    # Disallowed model rejected
    r = await client.post(
        "/llm/v1/messages",
        headers={"Authorization": f"Bearer {tok}"},
        json={"model": "gpt-4o-unauthorized", "messages": []},
    )
    assert r.status_code == 403
    assert r.json()["error"]["code"] == "MODEL_NOT_ALLOWED"

    # Request body exceeding max size rejected (413)
    r = await client.post(
        "/llm/v1/messages",
        headers={"Authorization": f"Bearer {tok}"},
        json={"model": "claude-sonnet-5-5", "messages": [{"role": "user", "content": "x" * 6000}]},
    )
    assert r.status_code == 413

    # Upstream timeout handled safely (503)
    recorder["mode"] = "timeout"
    r = await client.post(
        "/llm/v1/messages",
        headers={"Authorization": f"Bearer {tok}"},
        json={"model": "claude-sonnet-5-5", "messages": [{"role": "user", "content": "hi"}]},
    )
    assert r.status_code == 503
    assert r.json()["error"]["code"] == "GATEWAY_TIMEOUT"

    # Upstream error redacted safely
    recorder["mode"] = "upstream_error"
    r = await client.post(
        "/llm/v1/messages",
        headers={"Authorization": f"Bearer {tok}"},
        json={"model": "claude-sonnet-5-5", "messages": [{"role": "user", "content": "hi"}]},
    )
    assert r.status_code == 502
    assert "sk-ant-" not in r.text
    recorder["mode"] = "ok"

    # Cross-user token cannot be used to access another user's session/devices
    _, other_h = await _seed_user(container, "carol", eligible=ClaudeEligibilityStatus.APPROVED)
    r = await client.post(f"/sessions/{sess_ok}/device-token", headers=other_h, json={"device_id": dev_ok})
    assert r.status_code == 404

    # Expired token rejected
    async with container.database.session() as db:
        await db.execute(
            update(DeviceToken)
            .where(DeviceToken.token_hash == hash_device_token(tok))
            .values(expires_at=datetime.now(UTC) - timedelta(minutes=1))
        )
    r = await client.post(
        "/llm/v1/messages",
        headers={"Authorization": f"Bearer {tok}"},
        json={"model": "claude-sonnet-5-5", "messages": [{"role": "user", "content": "hi"}]},
    )
    assert r.status_code == 401

    # Issue a fresh token, then revoke device -> immediate loss of access
    tok2 = (
        await client.post(f"/sessions/{sess_ok}/device-token", headers=ok_h, json={"device_id": dev_ok})
    ).json()["token"]
    del_r = await client.delete(f"/devices/{dev_ok}", headers=ok_h)
    assert del_r.status_code == 204
    r = await client.post(
        "/llm/v1/messages",
        headers={"Authorization": f"Bearer {tok2}"},
        json={"model": "claude-sonnet-5-5", "messages": [{"role": "user", "content": "hi"}]},
    )
    assert r.status_code == 401

    # Re-register device, issue token, then deactivate user -> immediate rejection
    dev_ok2 = (
        await client.post(
            "/devices",
            headers=ok_h,
            json={"name": "Bob PC 2", "platform": "darwin", "fingerprint": "fp-bob-002"},
        )
    ).json()["id"]
    sess_ok2 = (
        await client.post(
            "/sessions",
            headers=ok_h,
            json={"location": "local", "local_folder": "/Users/bob/proj2", "device_id": dev_ok2},
        )
    ).json()["id"]
    tok3 = (
        await client.post(f"/sessions/{sess_ok2}/device-token", headers=ok_h, json={"device_id": dev_ok2})
    ).json()["token"]

    async with container.database.session() as db:
        await db.execute(update(User).where(User.id == u_ok.id).values(is_active=False))
    r = await client.post(
        "/llm/v1/messages",
        headers={"Authorization": f"Bearer {tok3}"},
        json={"model": "claude-sonnet-5-5", "messages": [{"role": "user", "content": "hi"}]},
    )
    assert r.status_code == 401

    # Reactivate user, revoke eligibility -> rejected
    async with container.database.session() as db:
        await db.execute(
            update(User)
            .where(User.id == u_ok.id)
            .values(is_active=True, claude_access_eligible=ClaudeEligibilityStatus.DENIED.value)
        )
    r = await client.post(
        "/llm/v1/messages",
        headers={"Authorization": f"Bearer {tok3}"},
        json={"model": "claude-sonnet-5-5", "messages": [{"role": "user", "content": "hi"}]},
    )
    assert r.status_code == 403
    assert r.json()["error"]["code"] == "CLAUDE_ACCESS_NOT_ENABLED"

    # Re-approve user, stop session -> token rejected
    async with container.database.session() as db:
        await db.execute(
            update(User)
            .where(User.id == u_ok.id)
            .values(claude_access_eligible=ClaudeEligibilityStatus.APPROVED.value)
        )
        await db.execute(
            update(CodingSession)
            .where(CodingSession.id == uuid.UUID(sess_ok2))
            .values(status=SessionStatus.STOPPED.value)
        )
    r = await client.post(
        "/llm/v1/messages",
        headers={"Authorization": f"Bearer {tok3}"},
        json={"model": "claude-sonnet-5-5", "messages": [{"role": "user", "content": "hi"}]},
    )
    assert r.status_code == 403
    assert r.json()["error"]["code"] == "SESSION_STOPPED"


@pytest.mark.asyncio
async def test_lcn_key_proxies_with_the_stored_claude_key(proxy_env):
    container, client, recorder = proxy_env
    admin, admin_headers = await _seed_user(container, "keyadmin", roles=["SUPER_ADMIN"])
    user, _headers = await _seed_user(container, "bob", eligible=ClaudeEligibilityStatus.APPROVED)
    real = "sk-ant-test-0123456789-WXYZ"

    issued = await client.post(f"/users/{user.id}/lcn-key", headers=admin_headers)
    assert issued.status_code == 200, issued.text
    raw = issued.json()["api_key"]

    missing = await client.post(
        "/llm/v1/messages",
        headers={"x-api-key": raw},
        json={"model": "claude-sonnet-5-5", "max_tokens": 16, "messages": [{"role": "user", "content": "hi"}]},
    )
    assert missing.status_code == 503
    assert missing.json()["error"]["code"] == "ANTHROPIC_KEY_MISSING"
    assert real not in missing.text and raw not in missing.text

    saved = await client.put(
        f"/users/{user.id}/claude-key", json={"api_key": real}, headers=admin_headers
    )
    assert saved.status_code == 200, saved.text
    assert container.secrets.get(f"secret://anthropic/user-{user.id}") == real

    r = await client.post(
        "/llm/v1/messages",
        headers={"Authorization": f"Bearer {raw}", "anthropic-version": "2023-06-01"},
        json={"model": "claude-sonnet-5-5", "max_tokens": 16, "messages": [{"role": "user", "content": "hi"}]},
    )
    assert r.status_code == 200, r.text
    assert r.json()["content"][0]["text"] == "Sync ok"
    # Upstream is LiteLLM (virtual key). The real Claude key stays server-side for the Anthropic hop.
    sent = recorder["last_request"]["headers"]
    assert sent["authorization"] == "Bearer vk-user-secret-999"
    assert real not in str(sent) and raw not in str(sent)

    async with container.database.session() as db:
        row = await db.get(User, user.id)
        assert row is not None
        assert row.lcn_key_hash == hash_lcn_key(raw)
        assert row.lcn_key_last_used_at is not None
        assert row.claude_key_hint == "WXYZ"

    stale = raw
    rotated = await client.post(f"/users/{user.id}/lcn-key", headers=admin_headers)
    assert rotated.json()["api_key"] != stale
    rejected = await client.post(
        "/llm/v1/messages",
        headers={"x-api-key": stale},
        json={"model": "claude-sonnet-5-5", "max_tokens": 16, "messages": [{"role": "user", "content": "hi"}]},
    )
    assert rejected.status_code == 401
    assert admin.id != user.id
