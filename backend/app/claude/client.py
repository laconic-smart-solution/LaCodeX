"""Seam between Laconic and the official Claude Agent SDK.

``SdkAgentClientFactory`` builds ``ClaudeAgentOptions`` and returns the SDK's
``ClaudeSDKClient`` (which runs the official Claude Code CLI, bundled with the
SDK, as a subprocess). Tests substitute a fake factory that yields SDK message
objects without starting Claude Code.
"""

from __future__ import annotations

import logging
from abc import ABC, abstractmethod
from collections.abc import AsyncIterator, Awaitable, Callable
from dataclasses import dataclass, field
from typing import Any, Protocol

from app.runtime.provider import AgentLaunchSpec

log = logging.getLogger(__name__)


class AgentClient(Protocol):
    async def __aenter__(self) -> AgentClient: ...
    async def __aexit__(self, *exc: Any) -> Any: ...
    async def query(self, prompt: str) -> None: ...
    def receive_response(self) -> AsyncIterator[Any]: ...
    async def interrupt(self) -> None: ...
    async def set_permission_mode(self, mode: str) -> None: ...


@dataclass
class AgentRunOptions:
    launch: AgentLaunchSpec
    model: str
    small_fast_model: str
    permission_mode: str
    resume_session_id: str | None
    system_prompt_append: str
    max_turns: int
    pre_tool_use_hook: Callable[..., Awaitable[dict]]
    can_use_tool: Callable[..., Awaitable[Any]]
    allow_web_tools: bool
    mcp_servers: dict[str, Any] = field(default_factory=dict)
    mcp_tool_timeout_seconds: int | None = None


class AgentClientFactory(ABC):
    @abstractmethod
    def create(self, options: AgentRunOptions) -> AgentClient: ...


class SdkAgentClientFactory(AgentClientFactory):
    def create(self, options: AgentRunOptions) -> AgentClient:
        from claude_agent_sdk import ClaudeAgentOptions, ClaudeSDKClient, HookMatcher

        env = dict(options.launch.env)
        env.update({
            "ANTHROPIC_MODEL": options.model,
            "ANTHROPIC_DEFAULT_HAIKU_MODEL": options.small_fast_model,
            "ANTHROPIC_SMALL_FAST_MODEL": options.small_fast_model,
        })
        if options.mcp_tool_timeout_seconds:
            # A tool may be waiting for the developer to answer on their own computer.
            env["MCP_TOOL_TIMEOUT"] = str(options.mcp_tool_timeout_seconds * 1000)
        disallowed = [] if options.allow_web_tools else ["WebFetch", "WebSearch"]
        sdk_options = ClaudeAgentOptions(
            cwd=str(options.launch.cwd),
            cli_path=options.launch.cli_path,
            env=env,
            model=options.model,
            permission_mode=options.permission_mode,  # never bypassPermissions
            resume=options.resume_session_id,
            max_turns=options.max_turns,
            # Custom prompt: this product is a general assistant in a chat UI, not Claude Code.
            # snapshot False so a resumed session picks up the current prompt on the next turn.
            system_prompt={"type": "custom", "prompt": options.system_prompt_append, "snapshot": False},
            # Load no user/project/local settings files: a repository's
            # .claude/settings.json could otherwise grant itself permissions.
            setting_sources=[],
            mcp_servers=options.mcp_servers,
            disallowed_tools=disallowed,
            can_use_tool=options.can_use_tool,
            hooks={"PreToolUse": [HookMatcher(matcher=None, hooks=[options.pre_tool_use_hook], timeout=30,
                                              on_failure="block")]},
            include_partial_messages=True,
            # Newer models omit thinking text unless the session asks for the summary.
            thinking={"type": "adaptive", "display": "summarized"},
            stderr=lambda line: log.debug("claude-cli", extra={"line": line[:500]}),
        )
        return ClaudeSDKClient(options=sdk_options)
