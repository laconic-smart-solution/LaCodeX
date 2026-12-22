"""The desktop bridge: policy, delivery over a real WebSocket, and its limits."""

import asyncio
import json
import uuid

import pytest
import websockets

from app.claude.computer import NOT_CONNECTED, ComputerBridge, build_tools
from app.claude.permissions import ToolPolicy
from app.core.redis import InMemoryBroker
from app.runtime.policy import get_command_policy
from tests.integration.test_websockets import _recv_until, server  # noqa: F401 - fixture

pytestmark = pytest.mark.integration


def test_policy_leaves_pc_paths_to_the_desktop_app(tmp_path):
    policy = ToolPolicy(get_command_policy(), allow_web=False)
    for tool in ("read_file", "list_dir", "write_file"):
        decision = policy.evaluate(f"mcp__pc__{tool}", {"path": "D:\\work\\a.txt"}, tmp_path, "default")
        assert decision.action == "allow", tool
    for tool in ("write_file", "edit_file"):
        assert policy.evaluate(f"mcp__pc__{tool}", {"path": "D:\\a"}, tmp_path, "plan").action == "deny"
    # Server paths and other external tools are treated as before.
    assert policy.evaluate("Read", {"file_path": "D:\\work\\a.txt"}, tmp_path, "default").action == "deny"
    assert policy.evaluate("mcp__other__x", {}, tmp_path, "default").action == "allow"


async def test_fails_at_once_without_a_desktop_app():
    bridge = ComputerBridge(InMemoryBroker(), timeout_seconds=600)
    ok, text = await asyncio.wait_for(bridge.request(uuid.uuid4(), "read_file", {"path": "x"}), 1)
    assert not ok and text == NOT_CONNECTED


async def test_only_the_claiming_connection_may_answer():
    bridge = ComputerBridge(InMemoryBroker(), timeout_seconds=30)
    session = uuid.uuid4()
    assert await bridge.claim(session, "first", "r1")
    assert not await bridge.claim(session, "second", "r1")
    assert not await bridge.deliver(session, "second", "r1", ok=True, text="forged")
    assert not await bridge.deliver(uuid.uuid4(), "first", "r1", ok=True, text="other session")
    assert await bridge.deliver(session, "first", "r1", ok=True, text="real")


async def test_request_round_trip_over_the_websocket(server, client, api, container, monkeypatch):  # noqa: F811
    u = await api.create_user("pcowner")
    p = await api.project(u)
    s = (await client.post("/sessions", json={"project_id": p["id"]}, headers=u["headers"])).json()
    session_id = uuid.UUID(s["id"])
    url = f"{server}/agent/{s['id']}?access_token={u['token']}"
    tools = {t.name: t for t in build_tools(container.computer, session_id)}
    # Answers must not be rate limited. Settings are shared by all tests, so restore them after.
    monkeypatch.setattr(container.settings, "rate_limit_per_minute", 0)

    async with websockets.connect(url) as web, websockets.connect(f"{url}&bridge=1") as desktop:
        await _recv_until(desktop, lambda f: f["type"] == "ws.replay_complete")
        await _recv_until(web, lambda f: f["type"] == "ws.replay_complete")
        await asyncio.sleep(0.2)

        call = asyncio.create_task(tools["read_file"].handler({"path": "D:\\a.txt", "extra": "dropped"}))
        frame = (await _recv_until(desktop, lambda f: f["type"] == "pc.request"))[-1]["data"]
        assert frame["op"] == "read_file" and frame["args"] == {"path": "D:\\a.txt"}
        await desktop.send(json.dumps({"type": "pc_result", "request_id": frame["request_id"],
                                       "ok": True, "text": "file body"}))
        result = await asyncio.wait_for(call, 10)
        assert result == {"content": [{"type": "text", "text": "file body"}], "is_error": False}

        # A plain browser tab is never asked.
        with pytest.raises(TimeoutError):
            await _recv_until(web, lambda f: f["type"] == "pc.request", timeout=0.5)

        # Closing the app answers what is pending instead of leaving Claude waiting.
        call = asyncio.create_task(container.computer.request(session_id, "list_dir", {"path": "D:\\"}))
        await _recv_until(desktop, lambda f: f["type"] == "pc.request")
        await desktop.close()
        ok, text = await asyncio.wait_for(call, 10)
        assert not ok and "disconnected" in text

    assert await container.computer.request(session_id, "list_folders", {}) == (False, NOT_CONNECTED)
