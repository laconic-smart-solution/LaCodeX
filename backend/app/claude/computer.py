"""Bridge to the developer's own computer through the desktop app.

Claude Code runs on the server. These in-process MCP tools hand each request to
the desktop app connected to the session; the app refuses protected folders and
asks the developer before it touches anything. The server never opens a path on
the developer's computer itself, and its approval is not trusted by the app.

Requests travel over the broker, so the runner and the WebSocket may live in
different API processes:

* ``pc:<session>:conn``        which connection is the desktop app (short TTL)
* ``pc:<session>:requests``    pub/sub channel, not stored or replayed
* ``pc:<session>:claim:<id>``  the one connection that was given a request
* ``pc:<session>:result:<id>`` queue the answer is pushed to
"""

from __future__ import annotations

import time
import uuid
from collections.abc import Callable
from typing import Any

from app.core.redis import Broker

SERVER_NAME = "pc"
TOOL_PREFIX = f"mcp__{SERVER_NAME}__"
WRITE_TOOLS = {f"{TOOL_PREFIX}write_file", f"{TOOL_PREFIX}edit_file"}
PRESENCE_TTL_SECONDS = 90
MAX_RESULT_CHARS = 600_000
_POLL_SECONDS = 5  # below the Redis socket timeout

NOT_CONNECTED = ("The developer's computer is not connected. Ask them to open this session in the "
                 "Laconic desktop app, then try again.")


class ComputerBridge:
    def __init__(self, broker: Broker, timeout_seconds: int) -> None:
        self.broker = broker
        self.timeout = timeout_seconds

    @staticmethod
    def channel(session_id: uuid.UUID) -> str:
        return f"pc:{session_id}:requests"

    @staticmethod
    def _presence(session_id: uuid.UUID) -> str:
        return f"pc:{session_id}:conn"

    @staticmethod
    def _claim(session_id: uuid.UUID, request_id: str) -> str:
        return f"pc:{session_id}:claim:{request_id}"

    @staticmethod
    def _results(session_id: uuid.UUID, request_id: str) -> str:
        return f"pc:{session_id}:result:{request_id}"

    # ------------------------------------------------------- the desktop's side
    async def attach(self, session_id: uuid.UUID, connection: str) -> None:
        await self.broker.set(self._presence(session_id), connection, PRESENCE_TTL_SECONDS)

    async def detach(self, session_id: uuid.UUID, connection: str, unanswered: set[str]) -> None:
        if await self.broker.get(self._presence(session_id)) == connection:
            await self.broker.delete(self._presence(session_id))
        for request_id in unanswered:
            await self.deliver(session_id, connection, request_id, ok=False,
                               text="The desktop app disconnected before answering")

    async def claim(self, session_id: uuid.UUID, connection: str, request_id: str) -> bool:
        """Only one window may show the question."""
        return await self.broker.set_if_absent(self._claim(session_id, request_id), connection,
                                               self.timeout + 30)

    async def deliver(self, session_id: uuid.UUID, connection: str, request_id: str, *, ok: bool,
                      text: str) -> bool:
        """Accept an answer only from the connection that was given the request."""
        key = self._claim(session_id, request_id)
        if await self.broker.get(key) != connection:
            return False
        await self.broker.delete(key)
        await self.broker.push(self._results(session_id, request_id),
                               {"ok": ok, "text": text[:MAX_RESULT_CHARS]})
        return True

    # ------------------------------------------------------- the agent's side
    async def request(self, session_id: uuid.UUID, op: str, args: dict[str, Any]) -> tuple[bool, str]:
        if not await self.broker.get(self._presence(session_id)):
            return False, NOT_CONNECTED
        request_id = uuid.uuid4().hex
        await self.broker.publish(self.channel(session_id), {
            "request_id": request_id, "op": op, "args": args, "timeout_seconds": self.timeout,
        })
        started = time.monotonic()
        while (waited := time.monotonic() - started) < self.timeout:
            answer = await self.broker.pop(self._results(session_id, request_id),
                                           min(_POLL_SECONDS, self.timeout - waited))
            if answer is not None:
                return bool(answer.get("ok")), str(answer.get("text", ""))
            if waited >= _POLL_SECONDS and not await self.broker.get(self._claim(session_id, request_id)):
                if not await self.broker.queue_length(self._results(session_id, request_id)):
                    return False, NOT_CONNECTED
        await self.broker.delete(self._claim(session_id, request_id))  # a late answer is dropped
        return False, "The developer did not answer in time"


_TOOLS: list[tuple[str, str, list[str]]] = [
    ("list_folders", "List the folders already shared from the developer's own computer. Other full paths "
                     "can be requested too; the developer is asked.", []),
    ("list_dir", "List a folder on the developer's computer.", ["path"]),
    ("read_file", "Read a text file on the developer's computer.", ["path"]),
    ("search", "Find files by name or text under a folder on the developer's computer.", ["path", "query"]),
    ("write_file", "Create or replace a text file on the developer's computer.", ["path", "content"]),
    ("edit_file", "Replace one exact piece of text in a file on the developer's computer.",
     ["path", "old_text", "new_text"]),
]


def build_tools(bridge: ComputerBridge, session_id: uuid.UUID) -> list[Any]:
    from claude_agent_sdk import ToolAnnotations, tool

    def make(name: str, description: str, params: list[str]):
        schema = {"type": "object", "properties": {p: {"type": "string"} for p in params}, "required": params}

        async def handler(args: dict[str, Any]) -> dict[str, Any]:
            ok, text = await bridge.request(session_id, name, {p: args.get(p) for p in params})
            return {"content": [{"type": "text", "text": text}], "is_error": not ok}

        # Without this a long file is replaced by a preview saved outside the project.
        return tool(name, description, schema,
                    annotations=ToolAnnotations(maxResultSizeChars=MAX_RESULT_CHARS))(handler)

    return [make(*definition) for definition in _TOOLS]


def build_mcp_servers(bridge: ComputerBridge, session_id: uuid.UUID,
                      tools_factory: Callable[..., list[Any]] = build_tools) -> dict[str, Any]:
    from claude_agent_sdk import create_sdk_mcp_server

    server = create_sdk_mcp_server(SERVER_NAME, tools=tools_factory(bridge, session_id))
    # Offer these tools to the model directly; otherwise Claude Code hides them behind tool search.
    return {SERVER_NAME: {**server, "alwaysLoad": True}}
