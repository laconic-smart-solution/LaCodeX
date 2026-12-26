"""Fake Claude Code client built from the *real* Agent SDK message types.

It mimics the SDK's control flow for tool calls: PreToolUse hook first, then
``can_use_tool`` when the hook asks (or has no opinion and the tool is not
read-only), so permission/approval logic is exercised exactly as wired.

Prompt mini-language (one directive per prompt):
* ``write <relpath> <content>`` – Write tool
* ``bash <command>``             – Bash tool
* ``read <abs-or-rel-path>``      – Read tool
* ``fail``                        – ResultMessage with is_error
* ``slow <seconds>``              – sleeps (for interrupt/stop tests)
* anything else                   – streamed text answer
"""

from __future__ import annotations

import asyncio
import uuid
from pathlib import Path
from typing import Any

from claude_agent_sdk import (
    AssistantMessage,
    PermissionResultAllow,
    ResultMessage,
    StreamEvent,
    SystemMessage,
    TextBlock,
    ToolPermissionContext,
    ToolResultBlock,
    ToolUseBlock,
    UserMessage,
)

from app.claude.client import AgentClientFactory, AgentRunOptions
from app.claude.permissions import READ_ONLY_TOOLS

MODEL = "claude-sonnet-5-5"


class FakeAgentClient:
    def __init__(self, options: AgentRunOptions, factory: FakeAgentClientFactory) -> None:
        self.options = options
        self.factory = factory
        self.sdk_session_id = options.resume_session_id or f"sdk-{uuid.uuid4()}"
        self._queue: asyncio.Queue = asyncio.Queue()
        self.interrupted = asyncio.Event()
        self.mode = options.permission_mode
        self.model = options.model
        self.turns = 0  # like Claude Code, results carry the totals of the whole conversation

    async def __aenter__(self) -> FakeAgentClient:
        self.factory.created.append(self)
        return self

    async def __aexit__(self, *exc: Any) -> None:
        self.factory.closed += 1

    async def query(self, prompt: str) -> None:
        self.factory.prompts.append(prompt)
        await self._queue.put(prompt)

    async def interrupt(self) -> None:
        self.interrupted.set()

    async def set_permission_mode(self, mode: str) -> None:
        self.mode = mode

    async def set_model(self, model: str | None = None) -> None:
        self.model = model

    async def _use_tool(self, name: str, tool_input: dict[str, Any]) -> tuple[bool, str]:
        tool_use_id = f"toolu_{uuid.uuid4().hex[:12]}"
        hook = await self.options.pre_tool_use_hook(
            {"hook_event_name": "PreToolUse", "tool_name": name, "tool_input": tool_input, "tool_use_id": tool_use_id},
            tool_use_id, None)
        decision = (hook.get("hookSpecificOutput") or {}).get("permissionDecision")
        if decision == "deny":
            return False, hook["hookSpecificOutput"]["permissionDecisionReason"]
        if decision == "ask" or name not in READ_ONLY_TOOLS:
            result = await self.options.can_use_tool(name, tool_input, ToolPermissionContext(tool_use_id=tool_use_id))
            if not isinstance(result, PermissionResultAllow):
                return False, result.message
        return True, tool_use_id

    async def receive_response(self):
        prompt: str = await self._queue.get()
        sid = self.sdk_session_id
        yield SystemMessage("init", {"session_id": sid, "model": self.options.model, "tools": ["Read", "Write", "Bash"],
                                     "permissionMode": self.mode, "cwd": str(self.options.launch.cwd)})
        words = prompt.split(" ", 2)
        verb = words[0].lower()
        is_error = False
        text = ""
        if verb in ("write", "bash", "read"):
            if verb == "write":
                name, tool_input = "Write", {"file_path": str(self.options.launch.cwd / words[1]),
                                             "content": words[2] if len(words) > 2 else ""}
            elif verb == "bash":
                name, tool_input = "Bash", {"command": prompt[5:]}
            else:
                name, tool_input = "Read", {"file_path": words[1]}
            tool_use_id = f"toolu_{uuid.uuid4().hex[:12]}"
            yield AssistantMessage([TextBlock(f"Using {name}."), ToolUseBlock(tool_use_id, name, tool_input)],
                                   MODEL, session_id=sid)
            allowed, detail = await self._use_tool(name, tool_input)
            if allowed and name == "Write":
                p = Path(tool_input["file_path"])
                p.parent.mkdir(parents=True, exist_ok=True)
                p.write_text(tool_input["content"], encoding="utf-8")
                content = f"File written: {words[1]}"
            elif allowed and name == "Bash":
                content = f"(fake) ran: {tool_input['command']}"
            elif allowed:
                content = "file contents"
            else:
                content = detail
            yield UserMessage([ToolResultBlock(tool_use_id, content, is_error=not allowed)])
            text = "Done." if allowed else "The action was not permitted."
        elif verb == "fail":
            is_error = True
            text = "Something failed."
        elif verb == "slow":
            try:
                await asyncio.wait_for(self.interrupted.wait(), timeout=float(words[1]))
            except TimeoutError:
                pass
            text = "interrupted" if self.interrupted.is_set() else "slow done"
        else:
            text = f"Echo: {prompt}"
            for chunk in (text[: len(text) // 2], text[len(text) // 2:]):
                yield StreamEvent(str(uuid.uuid4()), sid, {"type": "content_block_delta", "index": 0,
                                                           "delta": {"type": "text_delta", "text": chunk}})
        yield AssistantMessage([TextBlock(text)], MODEL, session_id=sid, message_id=f"msg_{uuid.uuid4().hex[:8]}")
        self.interrupted.clear()
        self.turns += 1
        n = self.turns
        yield ResultMessage(
            subtype="error_during_execution" if is_error else "success", duration_ms=12, duration_api_ms=10,
            is_error=is_error, num_turns=1, session_id=sid, total_cost_usd=0.0123 * n, result=text,
            usage={"input_tokens": 100, "output_tokens": 20},
            model_usage={MODEL: {"inputTokens": 100 * n, "outputTokens": 20 * n, "cacheReadInputTokens": 5 * n,
                                 "cacheCreationInputTokens": 7 * n, "webSearchRequests": 0, "costUSD": 0.0123 * n,
                                 "contextWindow": 200000, "maxOutputTokens": 32000}},
            uuid=str(uuid.uuid4()),
        )


class FakeAgentClientFactory(AgentClientFactory):
    def __init__(self) -> None:
        self.created: list[FakeAgentClient] = []
        self.prompts: list[str] = []
        self.options: list[AgentRunOptions] = []
        self.closed = 0

    def create(self, options: AgentRunOptions) -> FakeAgentClient:
        self.options.append(options)
        return FakeAgentClient(options, self)
