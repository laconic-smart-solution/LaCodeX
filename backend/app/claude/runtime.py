"""ClaudeRuntimeService: places agent runners and routes commands to them.

Commands for a session are pushed onto a Redis list (durable until consumed).
Whichever API process holds the session's ownership lease runs the
``AgentRunner`` and consumes the list, so any process can accept a request
for any session. A sweeper restarts work whose owner died (lease expired) and
marks sessions whose runtime vanished mid-turn as FAILED (resumable).
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
import os
import socket
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import select, update

from app.claude.events import EventType
from app.claude.runner import LEASE_TTL_SECONDS, AgentRunner, RunnerDeps, commands_queue, owner_key
from app.core.errors import QuotaExceededError, ServiceUnavailableError
from app.models import CodingSession, RuntimeInstance, RuntimeWorker
from app.models.enums import ACTIVE_SESSION_STATUSES, RuntimeStatus, SessionLocation, SessionStatus, WorkerStatus

log = logging.getLogger(__name__)
SWEEP_SECONDS = 15


class ClaudeRuntimeService:
    def __init__(self, deps: RunnerDeps) -> None:
        self.deps = deps
        self.runners: dict[uuid.UUID, AgentRunner] = {}
        self.process_token = f"{socket.gethostname()}:{os.getpid()}:{uuid.uuid4().hex[:8]}"
        self.worker_id: uuid.UUID | None = None
        self._sweeper: asyncio.Task | None = None
        self._lock = asyncio.Lock()

    # ------------------------------------------------------------------ startup
    async def startup(self, *, sweeper: bool = True) -> None:
        info = self.deps.runtime.worker_info()
        async with self.deps.database.session() as db:
            existing = await db.scalar(
                select(RuntimeWorker).where(RuntimeWorker.name == self.deps.settings.runtime_worker_name)
            )
            now = datetime.now(UTC)
            if existing is None:
                existing = RuntimeWorker(
                    id=uuid.uuid4(), name=self.deps.settings.runtime_worker_name, hostname=info["hostname"],
                    provider=info["provider"], isolation_level=info["isolation_level"], status=WorkerStatus.ONLINE,
                    capacity=self.deps.settings.claude_max_concurrent_runners, last_heartbeat_at=now,
                )
                db.add(existing)
            else:
                existing.hostname = info["hostname"]
                existing.provider = info["provider"]
                existing.isolation_level = info["isolation_level"]
                existing.status = WorkerStatus.ONLINE
                existing.last_heartbeat_at = now
            await db.flush()
            self.worker_id = existing.id
        if sweeper:
            self._sweeper = asyncio.create_task(self._sweep_loop(), name="runtime-sweeper")

    async def shutdown(self) -> None:
        if self._sweeper:
            self._sweeper.cancel()
        for runner in list(self.runners.values()):
            await runner.handle_command({"type": "stop"})
        tasks = [r.task for r in self.runners.values() if r.task]
        if tasks:
            await asyncio.wait(tasks, timeout=15)
            for t in tasks:
                t.cancel()
        with contextlib.suppress(Exception):
            async with self.deps.database.session() as db:
                await db.execute(update(RuntimeWorker).where(RuntimeWorker.id == self.worker_id)
                                 .values(status=WorkerStatus.OFFLINE))

    # ----------------------------------------------------------------- dispatch
    async def dispatch(self, session_id: uuid.UUID, command: dict[str, Any], *, start_runner: bool = True) -> None:
        await self.deps.broker.push(commands_queue(session_id), command)
        if start_runner:
            await self.ensure_runner(session_id)

    async def send_control(self, session_id: uuid.UUID, command: dict[str, Any]) -> bool:
        """Deliver a control command (stop/interrupt/approval/mode) only to a live runner.

        Control commands are never left queued for a future runner: a stale
        "stop" would otherwise kill the next run after a resume.
        """
        runner = self.runners.get(session_id)
        if runner and runner.task and not runner.task.done():
            await runner.handle_command(command)
            return True
        if await self.deps.broker.get(owner_key(session_id)):
            await self.deps.broker.push(commands_queue(session_id), command)
            return True
        return False

    async def ensure_runner(self, session_id: uuid.UUID) -> bool:
        """Start a runner here if no process owns the session. Returns True if one is now running here."""
        async with self._lock:
            existing = self.runners.get(session_id)
            if existing and existing.task and not existing.task.done():
                return True
            if await self.deps.broker.get(owner_key(session_id)):
                return False  # owned by another process (or a runner that is shutting down)
            if len(self.runners) >= self.deps.settings.claude_max_concurrent_runners:
                raise ServiceUnavailableError("All coding runtimes are busy; try again shortly", code="RUNTIME_BUSY")
            if not await self.deps.broker.set_if_absent(owner_key(session_id), self.process_token, LEASE_TTL_SECONDS):
                return False
            runner = AgentRunner(self.deps, session_id, self.process_token, self.worker_id)
            runner.task = asyncio.create_task(self._run(runner), name=f"runner-{session_id}")
            self.runners[session_id] = runner
            return True

    async def _run(self, runner: AgentRunner) -> None:
        try:
            await runner.run()
        finally:
            self.runners.pop(runner.session_id, None)
            # Work arrived while shutting down: start again (resumes the transcript).
            if not runner.stop_requested.is_set():
                with contextlib.suppress(Exception):
                    if await self.deps.broker.queue_length(commands_queue(runner.session_id)):
                        await self.ensure_runner(runner.session_id)

    async def check_user_capacity(self, user_id: uuid.UUID, session_id: uuid.UUID) -> None:
        async with self.deps.database.session() as db:
            active = (await db.scalars(select(CodingSession.id).where(
                CodingSession.user_id == user_id,
                CodingSession.status.in_(list(ACTIVE_SESSION_STATUSES)),
                CodingSession.id != session_id,
            ))).all()
        if len(active) >= self.deps.settings.claude_max_sessions_per_user:
            raise QuotaExceededError("Too many concurrently running sessions",
                                     details={"limit": self.deps.settings.claude_max_sessions_per_user})

    def is_local(self, session_id: uuid.UUID) -> bool:
        runner = self.runners.get(session_id)
        return bool(runner and runner.task and not runner.task.done())

    # ------------------------------------------------------------------ recovery
    async def _sweep_loop(self) -> None:
        while True:
            await asyncio.sleep(SWEEP_SECONDS)
            try:
                await self.sweep()
            except asyncio.CancelledError:
                raise
            except Exception:
                log.exception("runtime sweep failed")

    async def sweep(self) -> None:
        cutoff = datetime.now(UTC) - timedelta(hours=2)
        async with self.deps.database.session() as db:
            await db.execute(update(RuntimeWorker).where(RuntimeWorker.id == self.worker_id)
                             .values(last_heartbeat_at=datetime.now(UTC)))
            rows = (await db.execute(select(CodingSession.id, CodingSession.status).where(
                CodingSession.last_activity_at >= cutoff,
                CodingSession.location == SessionLocation.SERVER.value,
                CodingSession.status != SessionStatus.STOPPED))).all()
        for session_id, status in rows:
            if self.is_local(session_id) or await self.deps.broker.get(owner_key(session_id)):
                continue
            if await self.deps.broker.queue_length(commands_queue(session_id)):
                with contextlib.suppress(Exception):
                    await self.ensure_runner(session_id)
            elif status in ACTIVE_SESSION_STATUSES:
                await self._mark_lost(session_id)

    async def _mark_lost(self, session_id: uuid.UUID) -> None:
        async with self.deps.database.session() as db:
            changed = await db.scalar(update(CodingSession).where(
                CodingSession.id == session_id, CodingSession.status.in_(list(ACTIVE_SESSION_STATUSES))
            ).values(status=SessionStatus.FAILED, error_message="Runtime lost").returning(CodingSession.id))
            await db.execute(update(RuntimeInstance).where(
                RuntimeInstance.session_id == session_id,
                RuntimeInstance.status.in_([RuntimeStatus.STARTING, RuntimeStatus.RUNNING]),
            ).values(status=RuntimeStatus.FAILED, stopped_at=datetime.now(UTC)))
        if changed:
            await self.deps.permissions.cancel_pending(session_id)
            await self.deps.events.emit(session_id, EventType.SESSION_STATUS,
                                        {"status": SessionStatus.FAILED.value, "reason": "runtime_lost"})
