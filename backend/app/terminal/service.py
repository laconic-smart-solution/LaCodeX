"""Developer terminal: policy-checked command execution in the project directory.

This is a *command* terminal, not a raw shell: each request names an
allowlisted executable and its arguments, which are executed without a shell
(``CreateProcess`` / ``execve``) through the RuntimeProvider, in the project
directory, with a scrubbed environment, Job Object limits and a timeout.
Interactive programs can still receive stdin via ``input`` messages.
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
import re
import shlex
import shutil
import time
import uuid
from collections import defaultdict
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from sqlalchemy import update

from app.audit.service import RequestContext, record_audit
from app.claude.permissions import ToolPolicy
from app.core.config import Settings
from app.core.errors import AppError, PermissionDeniedError, QuotaExceededError, ValidationFailedError
from app.database.session import Database
from app.models import RuntimeInstance, Workspace
from app.models.enums import RuntimeKind, RuntimeStatus
from app.runtime.policy import CommandPolicy, CommandRisk
from app.runtime.provider import CommandSpec, ManagedProcess, ResourceLimits, RuntimeProvider
from app.security.redaction import redact_text

log = logging.getLogger(__name__)
_BATCH_UNSAFE = re.compile(r'[&|<>^%!"\r\n]')
Send = Callable[[dict[str, Any]], Awaitable[None]]


class TerminalManager:
    def __init__(self, settings: Settings, database: Database, runtime: RuntimeProvider, policy: CommandPolicy,
                 tool_policy: ToolPolicy, worker_id_getter: Callable[[], uuid.UUID | None]) -> None:
        self.settings = settings
        self.database = database
        self.runtime = runtime
        self.policy = policy
        self.tool_policy = tool_policy
        self.worker_id_getter = worker_id_getter
        self._per_user: dict[uuid.UUID, int] = defaultdict(int)

    def parse(self, command: str, env_path: str) -> list[str]:
        try:
            argv = shlex.split(command, posix=True)
        except ValueError as exc:
            raise ValidationFailedError(f"Could not parse command: {exc}") from exc
        if not argv:
            raise ValidationFailedError("Empty command")
        if not self.policy.executable_allowed(argv[0]):
            raise PermissionDeniedError(f"'{argv[0]}' is not an allowed terminal program",
                                        code="COMMAND_NOT_ALLOWED",
                                        details={"allowed": sorted(self.policy.terminal_executables)})
        resolved = shutil.which(argv[0], path=env_path)
        if not resolved:
            raise ValidationFailedError(f"'{argv[0]}' is not installed on the runtime worker")
        if resolved.lower().endswith((".cmd", ".bat")) and any(_BATCH_UNSAFE.search(a) for a in argv[1:]):
            # Batch wrappers (npm.cmd ...) are run by cmd.exe, which would interpret these characters.
            raise PermissionDeniedError("Arguments contain characters that are not allowed", code="COMMAND_NOT_ALLOWED")
        return [resolved, *argv[1:]]

    def check(self, command: str, project_dir: Path) -> CommandRisk:
        decision = self.policy.classify(command)
        if decision.risk == CommandRisk.DENIED:
            raise PermissionDeniedError(f"Command blocked by policy: {decision.reason}", code="COMMAND_BLOCKED")
        if problem := self.tool_policy.command_paths_ok(command, project_dir):
            raise PermissionDeniedError(problem, code="COMMAND_BLOCKED")
        return decision.risk

    async def execute(self, *, user_id: uuid.UUID, session_id: uuid.UUID, workspace: Workspace, project_dir: Path,
                      command: str, timeout: int | None, send: Send, stdin_queue: asyncio.Queue,
                      ctx: RequestContext | None) -> None:
        if not self.settings.terminal_enabled:
            raise PermissionDeniedError("Terminal is disabled", code="TERMINAL_DISABLED")
        self.runtime.ensure_execution_allowed()
        if self._per_user[user_id] >= self.settings.terminal_max_processes_per_user:
            raise QuotaExceededError("Too many running terminal processes")
        risk = self.check(command, project_dir)
        layout = self.runtime.layout(workspace.slug)
        env = self.runtime.base_env(layout)  # type: ignore[attr-defined]
        argv = self.parse(command, env.get("PATH", ""))
        timeout = max(1, min(timeout or self.settings.terminal_timeout_seconds, self.settings.terminal_timeout_seconds))
        spec = CommandSpec(argv=argv, cwd=project_dir, env=env,
                           limits=ResourceLimits(float(workspace.cpu_limit), workspace.memory_limit_mb))

        async with self.database.session() as db:
            instance = RuntimeInstance(worker_id=self.worker_id_getter(), workspace_id=workspace.id,
                                       session_id=session_id, kind=RuntimeKind.TERMINAL, status=RuntimeStatus.STARTING,
                                       metadata_={"executable": Path(argv[0]).name})
            db.add(instance)
            await record_audit(db, "terminal.exec", actor_id=user_id, resource_type="session", resource_id=session_id,
                               details={"command": redact_text(command)[:500], "risk": risk.value}, context=ctx)
            await db.flush()
            instance_id = instance.id

        self._per_user[user_id] += 1
        started = time.monotonic()
        proc: ManagedProcess | None = None
        timed_out = False
        try:
            proc = await self.runtime.spawn_command(spec)
            await self._instance(instance_id, status=RuntimeStatus.RUNNING, pid=proc.pid)
            await send({"type": "started", "process_id": str(instance_id), "pid": proc.pid, "command": command,
                        "job_limits": proc.metadata.get("job_assigned", False)})
            pump_in = asyncio.create_task(self._pump_stdin(proc, stdin_queue))
            try:
                await asyncio.wait_for(self._pump_stdout(proc, send), timeout=timeout)
                await asyncio.wait_for(proc.process.wait(), timeout=10)
            except TimeoutError:
                timed_out = True
                await proc.kill()
            finally:
                pump_in.cancel()
            code = proc.process.returncode
            await self._instance(instance_id, status=RuntimeStatus.STOPPED, exit_code=code,
                                 stopped_at=datetime.now(UTC))
            exit_frame = {"type": "exit", "process_id": str(instance_id), "exit_code": code, "timed_out": timed_out,
                          "duration_ms": int((time.monotonic() - started) * 1000)}
        except asyncio.CancelledError:
            if proc:
                await proc.kill()
            await self._instance(instance_id, status=RuntimeStatus.STOPPED, stopped_at=datetime.now(UTC))
            raise
        except Exception:
            await self._instance(instance_id, status=RuntimeStatus.FAILED, stopped_at=datetime.now(UTC))
            raise
        finally:
            self._per_user[user_id] -= 1
            if proc:
                proc.close()
        # Sent last, after all cleanup, so the client may immediately run the next command.
        await send(exit_frame)

    async def _pump_stdout(self, proc: ManagedProcess, send: Send) -> None:
        sent = 0
        limit = self.settings.terminal_max_output_bytes
        assert proc.process.stdout is not None
        while chunk := await proc.process.stdout.read(4096):
            if sent < limit:
                piece = chunk[: limit - sent]
                sent += len(piece)
                await send({"type": "output", "data": piece.decode("utf-8", errors="replace")})
                if sent >= limit:
                    await send({"type": "output_truncated", "limit_bytes": limit})

    @staticmethod
    async def _pump_stdin(proc: ManagedProcess, queue: asyncio.Queue) -> None:
        stdin = proc.process.stdin
        if stdin is None:
            return
        while True:
            data = await queue.get()
            if data is None:
                with contextlib.suppress(Exception):
                    stdin.close()
                return
            stdin.write(str(data).encode())
            with contextlib.suppress(ConnectionResetError, BrokenPipeError):
                await stdin.drain()

    async def _instance(self, instance_id: uuid.UUID, **values: Any) -> None:
        with contextlib.suppress(Exception):
            async with self.database.session() as db:
                await db.execute(update(RuntimeInstance).where(RuntimeInstance.id == instance_id).values(**values))


def terminal_error(exc: Exception) -> dict[str, Any]:
    if isinstance(exc, AppError):
        return {"type": "error", "code": exc.code, "message": exc.message, "details": exc.details}
    log.exception("terminal failure")
    return {"type": "error", "code": "TERMINAL_ERROR", "message": "Command failed to start"}
