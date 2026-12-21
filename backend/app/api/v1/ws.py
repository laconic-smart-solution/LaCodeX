"""WebSocket endpoints: agent event streaming and the developer terminal.

Browsers cannot set headers on WebSocket requests, so the access token is
passed as ``?access_token=``. Authentication and ownership are checked before
any data is sent; failures close the socket with an application close code:

* 4401 – not authenticated, 4403 – forbidden, 4404 – session not found,
  4409 – conflict, 4429 – rate limited, 1011 – server error.
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import uuid
from typing import Any

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from app.audit.service import RequestContext
from app.claude.events import events_channel
from app.claude.sessions import ClaudeAgentService, ClaudeSessionService
from app.core.container import Container
from app.core.errors import AppError, AuthenticationError, NotFoundError, PermissionDeniedError, RateLimitedError
from app.models import CodingSession, Project, User, Workspace
from app.models.enums import Permission
from app.terminal.service import terminal_error
from app.users.service import UserService
from app.workspaces.service import WorkspaceService

log = logging.getLogger(__name__)
router = APIRouter(tags=["streaming"])

CLOSE_CODES = {AuthenticationError: 4401, PermissionDeniedError: 4403, NotFoundError: 4404, RateLimitedError: 4429}


async def _authorize(ws: WebSocket, container: Container, session_id: uuid.UUID) -> tuple[User, CodingSession]:
    async with container.database.session() as db:
        users = UserService(db, WorkspaceService(db, container.runtime, container.settings))
        identity = await container.auth.authenticate(ws)
        user = await users.resolve_identity(identity)
        if Permission.CODING_USE.value not in user.permissions:
            raise PermissionDeniedError("Coding access is not enabled for this account")
        session = await ClaudeSessionService(db, container.settings).get_owned(session_id, user.id)
        db.expunge_all()
        return user, session


async def _reject(ws: WebSocket, exc: Exception) -> None:
    code = next((c for t, c in CLOSE_CODES.items() if isinstance(exc, t)), 1011)
    message = exc.message if isinstance(exc, AppError) else "Server error"
    with contextlib.suppress(Exception):
        await ws.send_json({"type": "ws.error", "data": {"code": getattr(exc, "code", "ERROR"), "message": message}})
        await ws.close(code=code, reason=message[:120])


def _ctx(ws: WebSocket) -> RequestContext:
    from app.api.deps import request_context

    return request_context(ws)


@router.websocket("/agent/{session_id}")
async def agent_stream(ws: WebSocket, session_id: uuid.UUID) -> None:
    """Real-time agent events. Query: ``access_token``, ``after_sequence`` (replay from),
    ``tail`` (when ``after_sequence`` is 0, replay only the latest N events).

    The desktop app adds ``bridge=1`` and then also receives ``pc.request`` frames, which it
    answers with ``{"type":"pc_result","request_id":…,"ok":…,"text":…}`` (see claude/computer.py).
    """
    container: Container = ws.app.state.container
    await ws.accept()
    try:
        user, session = await _authorize(ws, container, session_id)
    except Exception as exc:
        await _reject(ws, exc)
        return
    try:
        after = max(0, int(ws.query_params.get("after_sequence", "0")))
    except ValueError:
        after = 0
    try:
        tail = max(0, int(ws.query_params.get("tail", "0")))
    except ValueError:
        tail = 0

    send_lock = asyncio.Lock()
    desktop = ws.query_params.get("bridge") == "1"
    connection = uuid.uuid4().hex
    unanswered: set[str] = set()

    async def send(frame: dict[str, Any]) -> None:
        async with send_lock:
            await ws.send_text(json.dumps(frame, default=str))

    async def pump_events() -> None:
        last_seq = after
        async with container.broker.subscribe(events_channel(session_id)) as live:
            # Subscribed first, then replay: nothing between the two is lost.
            if after == 0 and tail > 0:
                batch = await container.events.history(session_id, latest=True, limit=min(tail, 2000))
                for event in batch:
                    await send(event)
                    last_seq = event["sequence"]
            else:
                while True:
                    batch = await container.events.history(session_id, after_sequence=last_seq, limit=1000)
                    for event in batch:
                        await send(event)
                        last_seq = event["sequence"]
                    if len(batch) < 1000:
                        break
            await send({"type": "ws.replay_complete", "data": {"last_sequence": last_seq}})
            async for event in live:
                seq = event.get("sequence")
                if seq is not None:
                    if seq <= last_seq:
                        continue  # already delivered by replay
                    if seq > last_seq + 1:  # gap (e.g. dropped pub/sub message): backfill from the DB
                        for missing in await container.events.history(session_id, after_sequence=last_seq,
                                                                      limit=seq - last_seq - 1):
                            await send(missing)
                    last_seq = seq
                await send(event)

    async def pump_computer_requests() -> None:
        async with container.broker.subscribe(container.computer.channel(session_id)) as requests:
            await container.computer.attach(session_id, connection)
            async for request in requests:
                if await container.computer.claim(session_id, connection, request["request_id"]):
                    unanswered.add(request["request_id"])
                    await send({"type": "pc.request", "data": request})

    async def handle_client() -> None:
        while True:
            raw = await ws.receive_text()
            try:
                msg = json.loads(raw)
                if not isinstance(msg, dict):
                    raise ValueError
            except ValueError:
                await send({"type": "ws.error", "data": {"code": "BAD_FRAME", "message": "Frames must be JSON objects"}})
                continue
            kind = msg.get("type")
            if kind == "ping":
                if desktop:
                    await container.computer.attach(session_id, connection)
                await send({"type": "ws.pong", "data": {}})
                continue
            # Answers to the agent's own requests: not user actions, so not rate limited.
            if kind == "pc_result" and desktop:
                request_id = str(msg.get("request_id", ""))
                if request_id in unanswered:
                    unanswered.discard(request_id)
                    await container.computer.deliver(session_id, connection, request_id,
                                                     ok=msg.get("ok") is True, text=str(msg.get("text", "")))
                continue
            if await container.broker.incr_window(f"ratelimit:user:{user.id}", 60) > container.settings.rate_limit_per_minute:
                await send({"type": "ws.error", "data": {"code": "RATE_LIMITED", "message": "Too many requests"}})
                continue
            try:
                async with container.database.session() as db:
                    agent = ClaudeAgentService(db, container.settings, container.runtime_service, container.events,
                                               container.permissions, container.runtime)
                    current = await ClaudeSessionService(db, container.settings).get_owned(session_id, user.id)
                    db_user = await db.get(User, user.id)
                    await db.refresh(db_user, attribute_names=["roles"])
                    if kind == "user_message":
                        content = str(msg.get("content", ""))
                        if not content.strip() or len(content) > 100_000:
                            raise AppError("content must be 1-100000 characters", code="VALIDATION_FAILED")
                        command_id = await agent.send_message(db_user, current, content, _ctx(ws))
                        await send({"type": "ws.ack", "data": {"command_id": str(command_id), "for": kind}})
                    elif kind == "approval_decision":
                        approval = await agent.decide_approval(
                            db_user, current, uuid.UUID(str(msg.get("approval_id"))),
                            msg.get("decision") == "approve", msg.get("message"), _ctx(ws))
                        await send({"type": "ws.ack", "data": {"for": kind, "approval_id": str(approval.id),
                                                                "status": approval.status}})
                    elif kind == "interrupt":
                        await agent.interrupt(current)
                        await send({"type": "ws.ack", "data": {"for": kind}})
                    elif kind == "stop":
                        await agent.stop(db_user, current, _ctx(ws))
                        await send({"type": "ws.ack", "data": {"for": kind}})
                    else:
                        raise AppError(f"Unknown frame type '{kind}'", code="BAD_FRAME")
            except AppError as exc:
                await send({"type": "ws.error", "data": {"code": exc.code, "message": exc.message,
                                                         "details": exc.details, "for": kind}})
            except ValueError:
                await send({"type": "ws.error", "data": {"code": "BAD_FRAME", "message": "Invalid identifier"}})

    try:
        await send({"type": "ws.connected", "data": {"session_id": str(session_id), "status": session.status,
                                                     "after_sequence": after}})
    except WebSocketDisconnect:
        return  # client went away right after connecting (e.g. React dev mode remounts)
    tasks = [asyncio.create_task(pump_events()), asyncio.create_task(handle_client())]
    if desktop:
        tasks.append(asyncio.create_task(pump_computer_requests()))
    try:
        done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
        for t in done:
            if t.exception() and not isinstance(t.exception(), WebSocketDisconnect):
                log.error("agent websocket task failed", exc_info=t.exception())
    finally:
        for t in tasks:
            t.cancel()
        if desktop:
            with contextlib.suppress(Exception):
                await container.computer.detach(session_id, connection, unanswered)
        with contextlib.suppress(Exception):
            await ws.close()


@router.websocket("/terminal/{session_id}")
async def terminal(ws: WebSocket, session_id: uuid.UUID) -> None:
    """Command terminal bound to a coding session's project directory.

    Client frames: ``{"type":"exec","command":"pytest -q","timeout":120}``,
    ``{"type":"input","data":"y\\n"}``, ``{"type":"eof"}``, ``{"type":"kill"}``, ``{"type":"ping"}``.
    """
    container: Container = ws.app.state.container
    await ws.accept()
    try:
        user, session = await _authorize(ws, container, session_id)
        async with container.database.session() as db:
            project = await db.get(Project, session.project_id)
            workspace = await db.get(Workspace, session.workspace_id)
            db.expunge_all()
        if not project or not workspace or workspace.owner_id != user.id:
            raise NotFoundError("Session not found")
        container.runtime.ensure_execution_allowed()
    except Exception as exc:
        await _reject(ws, exc)
        return
    project_dir = container.runtime.layout(workspace.slug).projects / project.slug
    project_dir.mkdir(parents=True, exist_ok=True)
    send_lock = asyncio.Lock()

    async def send(frame: dict[str, Any]) -> None:
        async with send_lock:
            await ws.send_json(frame)

    running: asyncio.Task | None = None
    stdin: asyncio.Queue = asyncio.Queue()
    try:
        await send({"type": "ready", "data": {"cwd": project.slug, "allowed_programs":
                                              sorted(container.terminal.policy.terminal_executables)}})
    except WebSocketDisconnect:
        return
    try:
        while True:
            msg = await ws.receive_json()
            kind = msg.get("type") if isinstance(msg, dict) else None
            if kind == "ping":
                await send({"type": "pong"})
            elif kind == "exec":
                if running and not running.done():
                    await asyncio.wait({running}, timeout=1)  # tolerate a command that is just finishing
                if running and not running.done():
                    await send({"type": "error", "code": "BUSY", "message": "A command is already running"})
                    continue
                stdin = asyncio.Queue()

                async def _run(command: str, timeout: int | None, q: asyncio.Queue) -> None:
                    try:
                        await container.terminal.execute(user_id=user.id, session_id=session_id, workspace=workspace,
                                                         project_dir=project_dir, command=command, timeout=timeout,
                                                         send=send, stdin_queue=q, ctx=_ctx(ws))
                    except asyncio.CancelledError:
                        raise
                    except Exception as exc:
                        await send(terminal_error(exc))

                timeout = msg.get("timeout")
                running = asyncio.create_task(_run(str(msg.get("command", "")),
                                                   int(timeout) if isinstance(timeout, int) else None, stdin))
            elif kind == "input":
                await stdin.put(str(msg.get("data", ""))[:65536])
            elif kind == "eof":
                await stdin.put(None)
            elif kind == "kill":
                if running and not running.done():
                    running.cancel()
                    await send({"type": "killed"})
            else:
                await send({"type": "error", "code": "BAD_FRAME", "message": "Unknown frame type"})
    except WebSocketDisconnect:
        pass
    finally:
        if running and not running.done():
            running.cancel()
            with contextlib.suppress(BaseException):
                await running
