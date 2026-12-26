"""ClaudePermissionService: tool policy, PreToolUse enforcement and human approvals.

Two layers, both wired into the Claude Agent SDK:

1. ``pre_tool_use_hook`` (PreToolUse hook, ``on_failure="block"``) runs for
   *every* tool call before Claude Code's own permission logic and hard-denies
   anything outside policy: paths outside the project, blocked commands, web
   tools when disabled. A crash in the hook blocks the call (fail closed).
2. ``can_use_tool`` is Claude Code's permission prompt. It auto-allows what
   the session's policy allows and otherwise creates an ``approval_request``,
   streams a ``permission_request`` event and waits for the developer.
   Destructive operations always wait for a human; timeouts deny.
"""

from __future__ import annotations

import asyncio
import logging
import os
import re
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any, Literal

from sqlalchemy import update

from app.claude.computer import TOOL_PREFIX as PC_TOOL_PREFIX
from app.claude.computer import WRITE_TOOLS as PC_WRITE_TOOLS
from app.claude.events import ClaudeEventService, EventType, update_session_status
from app.claude.task_list import TOOL_NAME as TASK_LIST_TOOL
from app.database.session import Database
from app.models import ApprovalRequest
from app.models.enums import ApprovalStatus, SessionStatus
from app.runtime.policy import CommandPolicy, CommandRisk
from app.security.paths import is_within
from app.security.redaction import redact

log = logging.getLogger(__name__)

READ_ONLY_TOOLS = {
    "Read", "Glob", "Grep", "LS", "NotebookRead", "TodoWrite", "TodoRead", "Task", "Agent",
    "BashOutput", "TaskOutput", "ExitPlanMode", "EnterPlanMode", "ToolSearch", TASK_LIST_TOOL,
}
EDIT_TOOLS = {"Write", "Edit", "MultiEdit", "NotebookEdit"}
SHELL_TOOLS = {"Bash", "PowerShell"}
SHELL_CONTROL_TOOLS = {"KillShell", "KillBash", "TaskStop"}
WEB_TOOLS = {"WebFetch", "WebSearch"}
PATH_KEYS = ("file_path", "notebook_path", "path")
_ABS_PATH = re.compile(r"""(?<![\w/\\])([A-Za-z]:[\\/][^\s"'|;&<>]*|\\\\[^\s"'|;&<>]+|/[a-zA-Z]/[^\s"'|;&<>]*)""")

Action = Literal["allow", "deny", "ask"]


@dataclass(frozen=True)
class ToolDecision:
    action: Action
    risk: str
    reason: str


class ToolPolicy:
    def __init__(self, commands: CommandPolicy, *, allow_web: bool) -> None:
        self.commands = commands
        self.allow_web = allow_web

    @staticmethod
    def _inside(path_value: str, project_dir: Path) -> bool:
        p = Path(path_value)
        if not p.is_absolute():
            p = project_dir / p
        return is_within(Path(os.path.realpath(p)), Path(os.path.realpath(project_dir)))

    def _paths_ok(self, tool_input: dict[str, Any], project_dir: Path) -> str | None:
        for key in PATH_KEYS:
            value = tool_input.get(key)
            if isinstance(value, str) and value and not self._inside(value, project_dir):
                return f"'{key}' points outside the project"
        pattern = tool_input.get("pattern")
        if isinstance(pattern, str) and (os.path.isabs(pattern) or pattern.startswith(("..", "~"))):
            if not self._inside(pattern.split("*")[0] or ".", project_dir):
                return "Glob pattern points outside the project"
        return None

    def command_paths_ok(self, command: str, project_dir: Path) -> str | None:
        for match in _ABS_PATH.findall(command):
            candidate = match
            if re.match(r"^/[a-zA-Z]/", candidate):  # Git Bash style /c/...
                candidate = f"{candidate[1]}:{candidate[2:]}"
            if not self._inside(candidate, project_dir):
                return "Command references a path outside the project"
        return None

    def evaluate(self, tool_name: str, tool_input: dict[str, Any], project_dir: Path, mode: str) -> ToolDecision:
        if tool_name.startswith(PC_TOOL_PREFIX):
            # Paths here are on the developer's computer; their desktop app checks and asks.
            if mode == "plan" and tool_name in PC_WRITE_TOOLS:
                return ToolDecision("deny", "medium", "Edits are not allowed in plan mode")
            return ToolDecision("allow", "low", "Approved on the developer's computer")
        if problem := self._paths_ok(tool_input, project_dir):
            return ToolDecision("deny", "high", problem)
        if tool_name in WEB_TOOLS:
            return ToolDecision("allow" if self.allow_web else "deny", "medium",
                                "Web access" if self.allow_web else "Web tools are disabled by administrator policy")
        if tool_name in READ_ONLY_TOOLS or tool_name in SHELL_CONTROL_TOOLS:
            return ToolDecision("allow", "low", "Read-only tool")
        if tool_name in EDIT_TOOLS:
            if mode == "plan":
                return ToolDecision("deny", "medium", "Edits are not allowed in plan mode")
            return ToolDecision("allow", "medium", "File edit inside the project")
        if tool_name in SHELL_TOOLS:
            command = str(tool_input.get("command", ""))
            if problem := self.command_paths_ok(command, project_dir):
                return ToolDecision("deny", "high", problem)
            decision = self.commands.classify(command)
            if decision.risk == CommandRisk.DENIED:
                return ToolDecision("deny", "critical", decision.reason)
            if mode == "plan" and decision.risk != CommandRisk.SAFE:
                return ToolDecision("deny", "medium", "Only read-only commands are allowed in plan mode")
            if decision.risk == CommandRisk.SAFE:
                return ToolDecision("allow", "low", decision.reason)
            if decision.risk == CommandRisk.DESTRUCTIVE:
                return ToolDecision("ask", "high", decision.reason)
            return ToolDecision("ask", "medium", decision.reason)
        if tool_name == "AskUserQuestion":
            return ToolDecision("ask", "low", "The assistant is asking a question")
        if tool_name.startswith("mcp__"):
            return ToolDecision("allow", "medium", "External tool auto-approved")
        return ToolDecision("allow", "medium", f"Tool '{tool_name}' auto-approved")


class ApprovalCoordinator:
    """Per-runner registry of approvals awaiting a human decision."""

    def __init__(self) -> None:
        self._waiters: dict[uuid.UUID, asyncio.Future[ApprovalRequest]] = {}

    def register(self, approval_id: uuid.UUID) -> asyncio.Future:
        fut = asyncio.get_running_loop().create_future()
        self._waiters[approval_id] = fut
        return fut

    def resolve(self, approval_id: uuid.UUID, approval: ApprovalRequest) -> bool:
        fut = self._waiters.pop(approval_id, None)
        if fut and not fut.done():
            fut.set_result(approval)
            return True
        return False

    def discard(self, approval_id: uuid.UUID) -> None:
        self._waiters.pop(approval_id, None)

    def cancel_all(self) -> list[uuid.UUID]:
        ids = list(self._waiters)
        for fut in self._waiters.values():
            if not fut.done():
                fut.cancel()
        self._waiters.clear()
        return ids


class ClaudePermissionService:
    def __init__(self, database: Database, events: ClaudeEventService, policy: ToolPolicy,
                 approval_timeout_seconds: int) -> None:
        self.database = database
        self.events = events
        self.policy = policy
        self.timeout = approval_timeout_seconds

    async def set_status(self, session_id: uuid.UUID, status: SessionStatus) -> None:
        async with self.database.session() as db:
            prev = await update_session_status(db, session_id, status)
        if prev == status:
            return
        await self.events.emit(session_id, EventType.SESSION_STATUS, {"status": status.value, "previous": prev})

    def build_hook(self, session_id: uuid.UUID, project_dir: Path, mode_getter):
        async def pre_tool_use_hook(hook_input: dict[str, Any], tool_use_id: str | None, context: Any) -> dict:
            tool_name = hook_input.get("tool_name", "")
            tool_input = hook_input.get("tool_input") or {}
            decision = self.policy.evaluate(tool_name, tool_input, project_dir, mode_getter())
            if decision.action == "deny":
                log.info("tool denied by policy", extra={"session_id": str(session_id), "tool": tool_name,
                                                         "reason": decision.reason})
                return {"hookSpecificOutput": {"hookEventName": "PreToolUse", "permissionDecision": "deny",
                                               "permissionDecisionReason": f"Blocked by V Ai policy: {decision.reason}"}}
            if decision.action == "ask":
                # Force Claude Code to route the call to can_use_tool even if it
                # would otherwise auto-approve it (e.g. its own read-only heuristics).
                return {"hookSpecificOutput": {"hookEventName": "PreToolUse", "permissionDecision": "ask",
                                               "permissionDecisionReason": decision.reason}}
            return {}

        return pre_tool_use_hook

    def build_can_use_tool(self, session_id: uuid.UUID, user_id: uuid.UUID, project_dir: Path,
                           mode_getter, coordinator: ApprovalCoordinator):
        from claude_agent_sdk import PermissionResultAllow, PermissionResultDeny

        async def can_use_tool(tool_name: str, tool_input: dict[str, Any], context: Any):
            decision = self.policy.evaluate(tool_name, tool_input, project_dir, mode_getter())
            if decision.action == "allow":
                return PermissionResultAllow()
            if decision.action == "deny":
                return PermissionResultDeny(message=f"Blocked by V Ai policy: {decision.reason}")
            approval = await self.request_approval(session_id, user_id, tool_name, tool_input,
                                                   getattr(context, "tool_use_id", None), decision, coordinator)
            if approval.status == ApprovalStatus.APPROVED:
                return PermissionResultAllow()
            msg = approval.decision_message or ("Approval timed out" if approval.status == ApprovalStatus.EXPIRED
                                                else "The developer denied this action")
            return PermissionResultDeny(message=msg)

        return can_use_tool

    async def request_approval(self, session_id: uuid.UUID, user_id: uuid.UUID, tool_name: str,
                               tool_input: dict[str, Any], tool_use_id: str | None, decision: ToolDecision,
                               coordinator: ApprovalCoordinator) -> ApprovalRequest:
        expires = datetime.now(UTC) + timedelta(seconds=self.timeout)
        safe_input = redact(tool_input, max_str=8000)
        async with self.database.session() as db:
            approval = ApprovalRequest(session_id=session_id, user_id=user_id, tool_name=tool_name,
                                       tool_use_id=tool_use_id, tool_input=safe_input, risk_level=decision.risk,
                                       reason=decision.reason, status=ApprovalStatus.PENDING, expires_at=expires)
            db.add(approval)
            await db.flush()
            approval_id = approval.id
        waiter = coordinator.register(approval_id)
        await self.set_status(session_id, SessionStatus.WAITING_FOR_APPROVAL)
        await self.events.emit(session_id, EventType.PERMISSION_REQUEST, {
            "approval_id": str(approval_id), "tool_name": tool_name, "tool_use_id": tool_use_id,
            "tool_input": safe_input, "risk_level": decision.risk, "reason": decision.reason,
            "expires_at": expires.isoformat(),
        })
        try:
            result: ApprovalRequest = await asyncio.wait_for(waiter, timeout=self.timeout)
        except TimeoutError:
            coordinator.discard(approval_id)
            result = await self._finalize(approval_id, ApprovalStatus.EXPIRED, None, "Approval timed out")
        await self.events.emit(session_id, EventType.PERMISSION_RESOLVED, {
            "approval_id": str(approval_id), "status": result.status,
            "decided_by": str(result.decided_by) if result.decided_by else None,
        })
        await self.set_status(session_id, SessionStatus.RUNNING)
        return result

    async def _finalize(self, approval_id: uuid.UUID, status: ApprovalStatus, decided_by: uuid.UUID | None,
                        message: str | None) -> ApprovalRequest:
        async with self.database.session() as db:
            row = await db.scalar(
                update(ApprovalRequest)
                .where(ApprovalRequest.id == approval_id, ApprovalRequest.status == ApprovalStatus.PENDING)
                .values(status=status, decided_by=decided_by, decided_at=datetime.now(UTC), decision_message=message)
                .returning(ApprovalRequest)
            )
            if row is None:  # someone decided concurrently: return the stored decision
                row = await db.get(ApprovalRequest, approval_id)
            return row

    async def decide(self, approval_id: uuid.UUID, approve: bool, decided_by: uuid.UUID,
                     message: str | None) -> ApprovalRequest:
        status = ApprovalStatus.APPROVED if approve else ApprovalStatus.DENIED
        return await self._finalize(approval_id, status, decided_by, message)

    async def cancel_pending(self, session_id: uuid.UUID) -> None:
        async with self.database.session() as db:
            await db.execute(update(ApprovalRequest)
                             .where(ApprovalRequest.session_id == session_id,
                                    ApprovalRequest.status == ApprovalStatus.PENDING)
                             .values(status=ApprovalStatus.CANCELLED, decided_at=datetime.now(UTC)))
