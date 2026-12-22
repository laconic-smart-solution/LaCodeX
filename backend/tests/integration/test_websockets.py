"""WebSocket streaming and terminal against a real uvicorn server on localhost."""

import asyncio
import json

import pytest
import uvicorn
import websockets

from tests.conftest import free_port, wait_for

pytestmark = pytest.mark.integration


@pytest.fixture
async def server(app):
    port = free_port()
    config = uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning", lifespan="off", ws="websockets-sansio")
    srv = uvicorn.Server(config)
    task = asyncio.create_task(srv.serve())
    while not srv.started:
        await asyncio.sleep(0.05)
    yield f"ws://127.0.0.1:{port}/api/v1"
    srv.should_exit = True
    await asyncio.wait_for(task, 10)


async def _recv_until(ws, predicate, timeout=15):
    frames = []
    async with asyncio.timeout(timeout):
        while True:
            frame = json.loads(await ws.recv())
            frames.append(frame)
            if predicate(frame):
                return frames


async def test_agent_stream_live_and_replay(server, client, api):
    u = await api.create_user("streamer")
    p = await api.project(u)
    s = (await client.post("/sessions", json={"project_id": p["id"]}, headers=u["headers"])).json()
    url = f"{server}/agent/{s['id']}?access_token={u['token']}"
    async with websockets.connect(url) as ws:
        hello = json.loads(await ws.recv())
        assert hello["type"] == "ws.connected"
        await _recv_until(ws, lambda f: f["type"] == "ws.replay_complete")
        await ws.send(json.dumps({"type": "user_message", "content": "stream me"}))
        frames = await _recv_until(ws, lambda f: f["type"] == "usage")
        types = [f["type"] for f in frames]
        assert "ws.ack" in types and "text_delta" in types and "assistant_message" in types
        deltas = [f for f in frames if f["type"] == "text_delta"]
        assert all(d["sequence"] is None and d["ephemeral"] for d in deltas)
        assert "".join(d["data"]["text"] for d in deltas) == "Echo: stream me"
        persisted = [f["sequence"] for f in frames if f.get("sequence")]
        assert persisted == sorted(persisted)
        await ws.send(json.dumps({"type": "ping"}))
        await _recv_until(ws, lambda f: f["type"] == "ws.pong")
        last = persisted[-1]

    # Reconnect and replay from a sequence: only later events, in order, then live.
    async with websockets.connect(f"{url}&after_sequence={last - 3}") as ws:
        frames = await _recv_until(ws, lambda f: f["type"] == "ws.replay_complete")
        seqs = [f["sequence"] for f in frames if f.get("sequence")]
        assert seqs[0] == last - 2 and seqs[-1] >= last


async def test_agent_approval_over_websocket(server, client, api):
    u = await api.create_user("wsapprove")
    p = await api.project(u)
    s = (await client.post("/sessions", json={"project_id": p["id"]}, headers=u["headers"])).json()
    async with websockets.connect(f"{server}/agent/{s['id']}?access_token={u['token']}") as ws:
        await _recv_until(ws, lambda f: f["type"] == "ws.replay_complete")
        await ws.send(json.dumps({"type": "user_message", "content": "bash python deploy.py"}))
        frames = await _recv_until(ws, lambda f: f["type"] == "permission_request")
        req = frames[-1]["data"]
        assert req["tool_name"] == "Bash" and "approval_id" in req
        await ws.send(json.dumps({"type": "approval_decision", "approval_id": req["approval_id"],
                                  "decision": "approve"}))
        await _recv_until(ws, lambda f: f["type"] == "tool_result")
        await ws.send(json.dumps({"type": "bogus"}))
        err = await _recv_until(ws, lambda f: f["type"] == "ws.error")
        assert err[-1]["data"]["code"] == "BAD_FRAME"


@pytest.mark.parametrize("token_kind", ["missing", "forged", "other_user"])
async def test_websocket_rejects_unauthorized(server, client, api, token_kind):
    owner = await api.create_user(f"o{token_kind}")
    other = await api.create_user(f"x{token_kind}")
    p = await api.project(owner)
    s = (await client.post("/sessions", json={"project_id": p["id"]}, headers=owner["headers"])).json()
    token = {"missing": "", "forged": "abc.def", "other_user": other["token"]}[token_kind]
    for path in ("agent", "terminal"):
        async with websockets.connect(f"{server}/{path}/{s['id']}?access_token={token}") as ws:
            frame = json.loads(await ws.recv())
            assert frame["type"] == "ws.error"
            with pytest.raises(websockets.ConnectionClosed) as info:
                await ws.recv()
            assert info.value.rcvd.code == (4404 if token_kind == "other_user" else 4401)


async def test_terminal_exec_and_policies(server, client, api):
    u = await api.create_user("term")
    p = await api.project(u)
    s = (await client.post("/sessions", json={"project_id": p["id"]}, headers=u["headers"])).json()
    async with websockets.connect(f"{server}/terminal/{s['id']}?access_token={u['token']}") as ws:
        ready = json.loads(await ws.recv())
        assert ready["type"] == "ready" and "python" in ready["data"]["allowed_programs"]

        await ws.send(json.dumps({"type": "exec", "command": "python -c \"import os;print(os.getcwd());print(os.environ.get('DB_PASSWORD'))\""}))
        frames = await _recv_until(ws, lambda f: f["type"] in ("exit", "error"))
        assert frames[-1]["type"] == "exit" and frames[-1]["exit_code"] == 0, frames
        output = "".join(f.get("data", "") for f in frames if f["type"] == "output")
        assert output.splitlines()[0].endswith("demo")
        assert output.splitlines()[1] == "None", "server secrets are not inherited"

        await ws.send(json.dumps({"type": "exec", "command": "powershell -c whoami"}))
        err = (await _recv_until(ws, lambda f: f["type"] == "error"))[-1]
        assert err["code"] == "COMMAND_NOT_ALLOWED"

        await ws.send(json.dumps({"type": "exec", "command": "git reset --hard; format c:"}))
        assert (await _recv_until(ws, lambda f: f["type"] == "error"))[-1]["code"] == "COMMAND_BLOCKED"

        await ws.send(json.dumps({"type": "exec", "command": "python C:\\Windows\\x.py"}))
        assert (await _recv_until(ws, lambda f: f["type"] == "error"))[-1]["code"] == "COMMAND_BLOCKED"

        # stdin + timeout + kill
        await ws.send(json.dumps({"type": "exec", "command": "python -c \"print(input()[::-1])\""}))
        await _recv_until(ws, lambda f: f["type"] == "started")
        await ws.send(json.dumps({"type": "input", "data": "olleh\n"}))
        frames = await _recv_until(ws, lambda f: f["type"] == "exit")
        assert "hello" in "".join(f.get("data", "") for f in frames)

        await ws.send(json.dumps({"type": "exec", "command": "python -c \"import time;time.sleep(30)\"",
                                  "timeout": 1}))
        frames = await _recv_until(ws, lambda f: f["type"] == "exit", timeout=20)
        assert frames[-1]["timed_out"] is True

        await ws.send(json.dumps({"type": "exec", "command": "python -c \"import time;time.sleep(30)\""}))
        await _recv_until(ws, lambda f: f["type"] == "started")
        await ws.send(json.dumps({"type": "kill"}))
        await _recv_until(ws, lambda f: f["type"] == "killed")

    auditor = await api.create_user("auditr", roles=["AUDITOR"])

    async def audited():
        r = await client.get("/admin/audit-logs", params={"action": "terminal.exec"}, headers=auditor["headers"])
        return r.json()["total"] >= 4

    await wait_for(audited)
