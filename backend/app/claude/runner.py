"""AgentRunner: owns one live Claude Code process for one coding session.

A runner is started on demand by ``ClaudeRuntimeService`` in whichever API
process wins the session's ownership lease in Redis. It consumes the
session's command queue (user messages, approval decisions, interrupts,
stop), drives the SDK client turn by turn, converts SDK messages into events
and records usage. After ``claude_idle_timeout_seconds`` without input it
shuts down; the next message resumes the conversation from Claude Code's
transcript via ``resume=<sdk_session_id>``.
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import Decimal
from pathlib import Path
from typing import Any

from sqlalchemy import select, update

from app.claude.client import AgentClientFactory, AgentRunOptions
from app.claude.computer import ComputerBridge, build_mcp_servers
from app.claude.events import ClaudeEventService, EventType, update_session_status
from app.claude.permissions import ApprovalCoordinator, ClaudePermissionService
from app.claude.task_list import task_list_server
from app.claude.translate import MessageTranslator
from app.core.config import REPO_ROOT, Settings
from app.core.redis import Broker
from app.database.session import Database
from app.litellm.gateway import ModelGateway
from app.models import ApprovalRequest, CodingSession, Project, RuntimeInstance, User, Workspace
from app.models.enums import CostSource, RuntimeKind, RuntimeStatus, SessionStatus
from app.runtime.provider import RuntimeProvider
from app.usage.running_total import TURN, TurnMeter, saved_totals
from app.usage.service import UsageService

log = logging.getLogger(__name__)

PLATFORM_PROMPT_FILE = REPO_ROOT / "agent-runtime" / "claude" / "system-prompt.md"
MAX_CLAUDE_MD_BYTES = 50_000
LEASE_TTL_SECONDS = 30
HEARTBEAT_SECONDS = 10


def commands_queue(session_id: uuid.UUID | str) -> str:
    return f"session:{session_id}:commands"


def owner_key(session_id: uuid.UUID | str) -> str:
    return f"session:{session_id}:owner"


@dataclass
class RunnerDeps:
    settings: Settings
    database: Database
    broker: Broker
    events: ClaudeEventService
    permissions: ClaudePermissionService
    runtime: RuntimeProvider
    gateway: ModelGateway
    client_factory: AgentClientFactory
    computer: ComputerBridge


def _computer_tools(bridge: ComputerBridge, session_id: uuid.UUID) -> dict[str, Any]:
    try:
        return build_mcp_servers(bridge, session_id)
    except Exception:  # an SDK mismatch must not stop sessions that never use the PC
        log.exception("desktop tools unavailable", extra={"session_id": str(session_id)})
        return {}


def build_system_prompt_append(project: Project, project_dir: Path) -> str:
    parts = []
    if PLATFORM_PROMPT_FILE.exists():
        parts.append(PLATFORM_PROMPT_FILE.read_text(encoding="utf-8"))
    if project.instructions:
        parts.append(f"# Project instructions\n\n{project.instructions}")
    claude_md = project_dir / "CLAUDE.md"
    if claude_md.is_file() and not claude_md.is_symlink():
        text = claude_md.read_bytes()[:MAX_CLAUDE_MD_BYTES].decode("utf-8", errors="replace")
        parts.append(f"# Contents of CLAUDE.md\n\n{text}")
    return "\n\n".join(parts)


class AgentRunner:
    def __init__(self, deps: RunnerDeps, session_id: uuid.UUID, lease_token: str, worker_id: uuid.UUID) -> None:
        self.deps = deps
        self.session_id = session_id
        self.lease_token = lease_token
        self.worker_id = worker_id
        self.prompts: asyncio.Queue[str] = asyncio.Queue()
        self.coordinator = ApprovalCoordinator()
        self.mode = "default"
        self.model: str | None = None  # wanted by the user; applied when the next turn starts
        self.client_model: str | None = None
        self.client: Any = None
        self.turn_active = False
        self.stop_requested = asyncio.Event()
        self.instance_id: uuid.UUID | None = None
        self.task: asyncio.Task | None = None
        self.meter = TurnMeter()

    # ------------------------------------------------------------------ helpers
    async def _set_status(self, status: SessionStatus, **extra: Any) -> None:
        async with self.deps.database.session() as db:
            prev = await update_session_status(db, self.session_id, status, **extra)
        if prev == status:
            return  # no transition: nothing to tell clients
        await self.deps.events.emit(self.session_id, EventType.SESSION_STATUS,
                                    {"status": status.value, "previous": prev})

    async def _emit(self, type_: str, data: dict[str, Any]) -> None:
        await self.deps.events.emit(self.session_id, type_, data)

    # --------------------------------------------------------------- lifecycle
    async def run(self) -> None:
        heartbeat = asyncio.create_task(self._heartbeat(), name=f"hb-{self.session_id}")
        commands = asyncio.create_task(self._consume_commands(), name=f"cmd-{self.session_id}")
        final_status: SessionStatus | None = None
        try:
            final_status = await self._run_client()
        except asyncio.CancelledError:
            final_status = SessionStatus.STOPPED
            raise
        except Exception as exc:  # runtime/SDK failure: session can be resumed later
            log.exception("agent runner failed", extra={"session_id": str(self.session_id)})
            final_status = SessionStatus.FAILED
            with contextlib.suppress(Exception):
                await self._emit(EventType.ERROR, {"code": "RUNTIME_ERROR", "message": _public_error(exc)})
                await self._set_status(SessionStatus.FAILED, error_message=_public_error(exc))
        finally:
            for t in (heartbeat, commands):
                t.cancel()
            self.coordinator.cancel_all()
            with contextlib.suppress(Exception):
                await self.deps.permissions.cancel_pending(self.session_id)
                if final_status == SessionStatus.STOPPED:
                    await self._set_status(SessionStatus.STOPPED, ended_at=datetime.now(UTC))
                await self._finish_instance(final_status)
            with contextlib.suppress(Exception):
                if await self.deps.broker.get(owner_key(self.session_id)) == self.lease_token:
                    await self.deps.broker.delete(owner_key(self.session_id))

    async def _load(self) -> tuple[CodingSession, Project, Workspace, User]:
        async with self.deps.database.session() as db:
            session = await db.get(CodingSession, self.session_id)
            if session is None:
                raise LookupError("session not found")
            project = await db.get(Project, session.project_id)
            workspace = await db.get(Workspace, session.workspace_id)
            user = await db.get(User, session.user_id)
            if not (project and workspace and user) or project.workspace_id != workspace.id \
                    or workspace.owner_id != user.id:
                raise PermissionError("session ownership mismatch")
            if not user.is_active:
                raise PermissionError("user is deactivated")
            await db.refresh(user, attribute_names=["roles"])
            return session, project, workspace, user

    async def _run_client(self) -> SessionStatus | None:
        deps = self.deps
        deps.runtime.ensure_execution_allowed()
        session, project, workspace, user = await self._load()
        self.mode = session.permission_mode
        self.model = self.client_model = session.model
        layout = await deps.runtime.provision(workspace.slug)
        project_dir = layout.projects / project.slug
        project_dir.mkdir(parents=True, exist_ok=True)

        async with deps.database.session() as db:
            credential = await deps.gateway.credential_for(db, user)
            instance = RuntimeInstance(worker_id=self.worker_id, workspace_id=workspace.id, session_id=session.id,
                                       kind=RuntimeKind.AGENT, status=RuntimeStatus.STARTING,
                                       last_heartbeat_at=datetime.now(UTC),
                                       metadata_={"isolation_level": deps.runtime.isolation_level})
            db.add(instance)
            await db.flush()
            self.instance_id = instance.id

        await self._set_status(SessionStatus.INITIALIZING, started_at=session.started_at or datetime.now(UTC))
        launch = deps.runtime.agent_launch_spec(layout, project_dir, deps.gateway.agent_env(credential))
        options = AgentRunOptions(
            launch=launch,
            model=session.model,
            small_fast_model=deps.settings.claude_small_fast_model,
            permission_mode=session.permission_mode,
            resume_session_id=session.sdk_session_id,
            system_prompt_append=build_system_prompt_append(project, project_dir),
            max_turns=deps.settings.claude_max_turns,
            pre_tool_use_hook=deps.permissions.build_hook(session.id, project_dir, lambda: self.mode),
            can_use_tool=deps.permissions.build_can_use_tool(session.id, user.id, project_dir, lambda: self.mode,
                                                             self.coordinator),
            allow_web_tools=deps.settings.claude_allow_web_tools,
            mcp_servers={**_computer_tools(deps.computer, session.id), **task_list_server()},
            mcp_tool_timeout_seconds=deps.computer.timeout + 60,
        )
        translator = MessageTranslator(project_dir)
        translator.sdk_session_id = session.sdk_session_id
        context = {"user_id": user.id, "workspace_id": workspace.id, "project_id": project.id}

        if session.sdk_session_id:
            from app.claude.sessions import os_path, transcript_path  # imports this module

            # Read before Claude Code starts: these are the totals it is about to restore.
            transcript = os_path(transcript_path(layout.claude_config, project_dir, session.sdk_session_id))
            self.meter = TurnMeter(await asyncio.to_thread(saved_totals, transcript, session.sdk_session_id))

        async with deps.client_factory.create(options) as client:
            self.client = client
            await self._update_instance(RuntimeStatus.RUNNING)
            async with deps.database.session() as db:
                await db.execute(update(CodingSession).where(CodingSession.id == self.session_id).values(
                    runtime_metadata={"cwd": str(project_dir), "claude_config_dir": str(layout.claude_config),
                                      "runtime_provider": deps.runtime.name,
                                      "isolation_level": deps.runtime.isolation_level,
                                      "worker_id": str(self.worker_id)}))
            idle_status = SessionStatus.COMPLETED if session.turn_count else SessionStatus.CREATED
            await self._set_status(idle_status)
            while True:
                prompt = await self._next_prompt()
                if prompt is None:
                    break
                await self._turn(client, prompt, translator, context)
            self.client = None
        return SessionStatus.STOPPED if self.stop_requested.is_set() else None

    async def _next_prompt(self) -> str | None:
        if self.stop_requested.is_set():
            return None
        get = asyncio.create_task(self.prompts.get())
        stop = asyncio.create_task(self.stop_requested.wait())
        done, pending = await asyncio.wait({get, stop}, timeout=self.deps.settings.claude_idle_timeout_seconds,
                                           return_when=asyncio.FIRST_COMPLETED)
        for t in pending:
            t.cancel()
        if get in done and not self.stop_requested.is_set():
            return get.result()
        if get in done:  # stop raced with a prompt: put it back for the next runner
            await self.deps.broker.push(commands_queue(self.session_id),
                                        {"type": "user_message", "content": get.result()})
        return None

    async def _turn(self, client: Any, prompt: str, translator: MessageTranslator, ctx: dict[str, Any]) -> None:
        self.turn_active = True
        await self._set_status(SessionStatus.RUNNING)
        result_seen = False
        try:
            if self.model != self.client_model:
                await client.set_model(self.model)
                self.client_model = self.model
            await client.query(prompt)
            async for msg in client.receive_response():
                prev_sdk_id = translator.sdk_session_id
                rows = self.meter.turn_rows(msg) if type(msg).__name__ == "ResultMessage" else None
                for type_, data in translator.translate(msg):
                    if rows is not None and type_ == EventType.SESSION_COMPLETED:
                        data |= {"estimated_cost_usd": float(_cost(rows)), **TURN}
                    await self._emit(type_, data)
                if translator.sdk_session_id and translator.sdk_session_id != prev_sdk_id:
                    await self._save_sdk_session_id(translator.sdk_session_id)
                if rows is not None:
                    result_seen = True
                    await self._on_result(msg, rows, ctx)
        finally:
            self.turn_active = False
        if not result_seen:
            await self._set_status(SessionStatus.STOPPED if self.stop_requested.is_set() else SessionStatus.COMPLETED)

    async def _save_sdk_session_id(self, sdk_id: str) -> None:
        async with self.deps.database.session() as db:
            await db.execute(update(CodingSession).where(CodingSession.id == self.session_id)
                             .values(sdk_session_id=sdk_id))

    async def _on_result(self, result: Any, rows: list[dict[str, Any]], ctx: dict[str, Any]) -> None:
        status = SessionStatus.FAILED if result.is_error and result.subtype != "error_max_turns" else SessionStatus.COMPLETED
        if self.stop_requested.is_set():
            status = SessionStatus.STOPPED
        in_tokens = sum(r["input_tokens"] for r in rows)
        out_tokens = sum(r["output_tokens"] for r in rows)
        cost = _cost(rows)
        async with self.deps.database.session() as db:
            usage = UsageService(db, self.deps.settings)
            await usage.record(user_id=ctx["user_id"], workspace_id=ctx["workspace_id"],
                               project_id=ctx["project_id"], session_id=self.session_id, rows=rows,
                               api_requests=max(1, int(result.num_turns or 1)),
                               request_status="ERROR" if result.is_error else "SUCCESS",
                               external_id=getattr(result, "uuid", None) or f"{result.session_id}:{uuid.uuid4()}",
                               cost_source=CostSource.CLAUDE_CODE_ESTIMATE)
            await db.execute(update(CodingSession).where(CodingSession.id == self.session_id).values(
                turn_count=CodingSession.turn_count + 1,
                total_input_tokens=CodingSession.total_input_tokens + in_tokens,
                total_output_tokens=CodingSession.total_output_tokens + out_tokens,
                estimated_cost_usd=CodingSession.estimated_cost_usd + cost,
                sdk_session_id=result.session_id,
                error_message=(result.subtype if result.is_error else None),
            ))
            user = await db.get(User, ctx["user_id"])
            crossed = await usage.check_alerts(user) if user else []
        await self._emit(EventType.USAGE, {
            "input_tokens": in_tokens, "output_tokens": out_tokens,
            "cache_read_tokens": sum(r["cache_read_tokens"] for r in rows),
            "cache_creation_tokens": sum(r["cache_creation_tokens"] for r in rows),
            "estimated_cost_usd": str(cost), "cost_source": CostSource.CLAUDE_CODE_ESTIMATE.value, **TURN,
            "models": [r["model"] for r in rows],
        })
        for threshold in crossed:
            await self._emit(EventType.ERROR if threshold >= 1 else EventType.SYSTEM,
                             {"code": "BUDGET_ALERT", "subtype": "budget_alert", "threshold": threshold,
                              "message": f"Monthly AI budget {int(threshold * 100)}% used"})
        await self._set_status(status, **({"ended_at": datetime.now(UTC)} if status == SessionStatus.STOPPED else {}))

    # ---------------------------------------------------------------- commands
    async def _consume_commands(self) -> None:
        queue = commands_queue(self.session_id)
        while not self.stop_requested.is_set():
            try:
                cmd = await self.deps.broker.pop(queue, timeout=1.0)
            except asyncio.CancelledError:
                raise
            except Exception:
                log.exception("command queue read failed", extra={"session_id": str(self.session_id)})
                await asyncio.sleep(1)
                continue
            if cmd:
                try:
                    await self.handle_command(cmd)
                except Exception:
                    log.exception("command failed", extra={"session_id": str(self.session_id), "type": cmd.get("type")})

    async def handle_command(self, cmd: dict[str, Any]) -> None:
        kind = cmd.get("type")
        if kind == "user_message":
            await self.prompts.put(str(cmd["content"]))
        elif kind == "approval_decision":
            approval_id = uuid.UUID(cmd["approval_id"])
            async with self.deps.database.session() as db:
                approval = await db.scalar(select(ApprovalRequest).where(
                    ApprovalRequest.id == approval_id, ApprovalRequest.session_id == self.session_id))
            if approval is not None:
                self.coordinator.resolve(approval_id, approval)
        elif kind == "set_permission_mode":
            self.mode = cmd["mode"]
            if self.client is not None:
                with contextlib.suppress(Exception):
                    await self.client.set_permission_mode(self.mode)
        elif kind == "set_model":
            self.model = cmd["model"]
        elif kind == "interrupt":
            if self.client is not None and self.turn_active:
                await self.client.interrupt()
        elif kind == "stop":
            self.stop_requested.set()
            self.coordinator.cancel_all()
            if self.client is not None and self.turn_active:
                with contextlib.suppress(Exception):
                    await self.client.interrupt()

    # ---------------------------------------------------------------- heartbeat
    async def _heartbeat(self) -> None:
        while True:
            await asyncio.sleep(HEARTBEAT_SECONDS)
            try:
                if await self.deps.broker.get(owner_key(self.session_id)) == self.lease_token:
                    await self.deps.broker.expire(owner_key(self.session_id), LEASE_TTL_SECONDS)
                else:
                    log.error("lost session lease; stopping runner", extra={"session_id": str(self.session_id)})
                    self.stop_requested.set()
                if self.instance_id:
                    async with self.deps.database.session() as db:
                        await db.execute(update(RuntimeInstance).where(RuntimeInstance.id == self.instance_id)
                                         .values(last_heartbeat_at=datetime.now(UTC)))
            except asyncio.CancelledError:
                raise
            except Exception:
                log.exception("heartbeat failed", extra={"session_id": str(self.session_id)})

    async def _update_instance(self, status: RuntimeStatus) -> None:
        if not self.instance_id:
            return
        async with self.deps.database.session() as db:
            await db.execute(update(RuntimeInstance).where(RuntimeInstance.id == self.instance_id)
                             .values(status=status, last_heartbeat_at=datetime.now(UTC)))

    async def _finish_instance(self, final_status: SessionStatus | None) -> None:
        if not self.instance_id:
            return
        async with self.deps.database.session() as db:
            await db.execute(update(RuntimeInstance).where(RuntimeInstance.id == self.instance_id).values(
                status=RuntimeStatus.FAILED if final_status == SessionStatus.FAILED else RuntimeStatus.STOPPED,
                stopped_at=datetime.now(UTC)))


def _cost(rows: list[dict[str, Any]]) -> Decimal:
    return sum((r["estimated_cost_usd"] for r in rows), Decimal(0))


def _public_error(exc: BaseException) -> str:
    """Error text safe to show developers (no paths, env or credentials)."""
    name = type(exc).__name__
    known = {
        "CLINotFoundError": "Claude Code runtime is not installed on the worker",
        "CLIConnectionError": "Could not connect to the Claude Code runtime",
        "ProcessError": "The Claude Code runtime exited unexpectedly",
        "CLIJSONDecodeError": "The Claude Code runtime returned malformed output",
        "PermissionError": "Session ownership validation failed",
    }
    if name in known:
        return known[name]
    if getattr(exc, "code", None) and getattr(exc, "message", None):  # AppError
        return str(exc.message)
    return "The coding agent failed unexpectedly"
