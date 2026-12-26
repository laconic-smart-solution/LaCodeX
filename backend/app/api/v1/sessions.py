from __future__ import annotations

import uuid
from urllib.parse import urlparse, urlunparse

from fastapi import APIRouter, Query, Request, Response, status

from app.api.deps import (
    AgentServiceDep,
    ContainerDep,
    CtxDep,
    CurrentUser,
    DbDep,
    DeviceServiceDep,
    FileServiceDep,
    ProjectServiceDep,
    SessionServiceDep,
    WorkspaceServiceDep,
)
from app.claude.attachments import resolve_attachments
from app.claude.sessions import ClaudeAgentService
from app.core.errors import AppError
from app.devices.service import DeviceService
from app.models import CodingSession
from app.models.enums import ApprovalStatus, SessionLocation, SessionStatus
from app.schemas.common import ERROR_RESPONSES, Page
from app.schemas.devices import DeviceTokenOut, DeviceTokenRequest
from app.schemas.sessions import (
    ApprovalDecision,
    ApprovalOut,
    LocalEventBatchIn,
    LocalEventBatchOut,
    MessageAccepted,
    MessageCreate,
    SessionCreate,
    SessionEventOut,
    SessionFork,
    SessionForkOut,
    SessionOut,
    SessionUpdate,
)

router = APIRouter(prefix="/sessions", tags=["sessions"], responses=ERROR_RESPONSES)


def _out(session: CodingSession, agent: ClaudeAgentService) -> SessionOut:
    out = SessionOut.model_validate(session)
    out.resumable = agent.resumable(session) or (not session.sdk_session_id)
    return out


@router.post("", response_model=SessionOut, status_code=status.HTTP_201_CREATED,
             summary="Create a coding session (server or local 'On this computer')")
async def create_session(body: SessionCreate, user: CurrentUser, db: DbDep, workspaces: WorkspaceServiceDep,
                         projects: ProjectServiceDep, sessions: SessionServiceDep, agent: AgentServiceDep,
                         devices: DeviceServiceDep, ctx: CtxDep) -> SessionOut:
    ws = await workspaces.get_for_owner(user.id)
    project = await projects.get_owned(body.project_id, user.id) if body.project_id else None
    if body.location == SessionLocation.LOCAL.value:
        DeviceService.ensure_local_access_allowed(user)
        assert body.device_id is not None
        await devices.get_active_owned(body.device_id, user.id)
    else:
        await workspaces.ensure_running(ws)
    session = await sessions.create(user, ws, project, body, ctx)
    await db.commit()
    if body.initial_prompt and body.location == SessionLocation.SERVER.value:
        await agent.send_message(user, session, body.initial_prompt, ctx)
        await db.refresh(session)
    return _out(session, agent)


@router.delete("/{session_id}", status_code=status.HTTP_204_NO_CONTENT,
               summary="Delete a coding session (stops runtime and revokes local device tokens)")
async def delete_session(session_id: uuid.UUID, user: CurrentUser, sessions: SessionServiceDep,
                         agent: AgentServiceDep, devices: DeviceServiceDep, ctx: CtxDep) -> Response:
    session = await sessions.get_owned(session_id, user.id)
    if session.location == SessionLocation.SERVER.value and session.status != SessionStatus.STOPPED.value:
        await agent.stop(user, session, ctx)
    else:
        await devices.revoke_for_session(session.id)
    await sessions.delete(user, session, ctx)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/{session_id}/device-token", response_model=DeviceTokenOut, status_code=status.HTTP_201_CREATED,
             summary="Issue a short-lived opaque device token for a local session")
async def issue_session_device_token(
    session_id: uuid.UUID,
    request: Request,
    user: CurrentUser,
    sessions: SessionServiceDep,
    devices: DeviceServiceDep,
    container: ContainerDep,
    ctx: CtxDep,
    body: DeviceTokenRequest | None = None,
) -> DeviceTokenOut:
    session = await sessions.get_owned(session_id, user.id)
    raw, token_row = await devices.issue_session_token(
        user, session, device_id=body.device_id if body else None, ctx=ctx
    )
    parsed = urlparse(str(request.base_url).rstrip("/"))
    scheme = parsed.scheme
    fwd_proto = request.headers.get("x-forwarded-proto", "").split(",")[0].strip().lower()
    if fwd_proto in {"http", "https"}:
        scheme = fwd_proto
    elif scheme == "http" and parsed.netloc:
        # Behind SSL-terminating reverse proxies (e.g. Apache) that omit X-Forwarded-Proto,
        # upgrade to https when the Host matches an https entry in CORS_ORIGINS.
        host_lower = parsed.netloc.lower()
        for origin in container.settings.cors_origins:
            op = urlparse(origin)
            if op.scheme == "https" and op.netloc.lower() == host_lower:
                scheme = "https"
                break
    base_origin = urlunparse((scheme, parsed.netloc, "", "", "", "")).rstrip("/")
    llm_base_url = f"{base_origin}{container.settings.api_prefix}/llm"
    return DeviceTokenOut(
        token=raw,
        token_prefix=token_row.token_prefix,
        device_id=token_row.device_id,
        session_id=session.id,
        expires_at=token_row.expires_at,
        llm_base_url=llm_base_url,
    )


@router.post("/{session_id}/events", response_model=LocalEventBatchOut, status_code=status.HTTP_202_ACCEPTED,
             summary="Upload a validated batch of events from a local session")
async def ingest_local_session_events(
    session_id: uuid.UUID,
    body: LocalEventBatchIn,
    user: CurrentUser,
    sessions: SessionServiceDep,
    ctx: CtxDep,
) -> LocalEventBatchOut:
    session = await sessions.get_owned(session_id, user.id)
    accepted, skipped, last_seq = await sessions.ingest_local_events(user, session, body, ctx)
    return LocalEventBatchOut(accepted=accepted, skipped_duplicates=skipped, last_sequence=last_seq)


@router.get("", response_model=Page[SessionOut], summary="List my coding sessions")
async def list_sessions(user: CurrentUser, sessions: SessionServiceDep, agent: AgentServiceDep,
                        project_id: uuid.UUID | None = None, status_: SessionStatus | None = Query(None, alias="status"),
                        limit: int = Query(50, ge=1, le=200), offset: int = Query(0, ge=0)) -> Page[SessionOut]:
    rows, total = await sessions.list(user.id, project_id=project_id, status=status_, limit=limit, offset=offset)
    return Page(items=[_out(s, agent) for s in rows], total=total, limit=limit, offset=offset)


@router.get("/{session_id}", response_model=SessionOut, summary="Session details")
async def get_session(session_id: uuid.UUID, user: CurrentUser, sessions: SessionServiceDep,
                      agent: AgentServiceDep) -> SessionOut:
    return _out(await sessions.get_owned(session_id, user.id), agent)


@router.patch("/{session_id}", response_model=SessionOut, summary="Rename a session, move it, or change its model or permission mode")
async def update_session(session_id: uuid.UUID, body: SessionUpdate, user: CurrentUser, sessions: SessionServiceDep,
                         projects: ProjectServiceDep, agent: AgentServiceDep, db: DbDep) -> SessionOut:
    session = await sessions.get_owned(session_id, user.id)
    if body.permission_mode == "auto" and session.location != SessionLocation.LOCAL.value:
        raise AppError("Auto mode is only available for On this computer sessions")
    if body.project_id is not None:
        if session.location == SessionLocation.LOCAL.value:
            raise AppError("On this computer sessions stay on this computer")
        await projects.get_owned(body.project_id, user.id)
    session = await sessions.update(session, body)
    await db.commit()
    if body.permission_mode:
        await agent.set_permission_mode(session, body.permission_mode)
    if body.model:
        await agent.set_model(session, body.model)
    return _out(session, agent)


@router.post("/{session_id}/messages", response_model=MessageAccepted, status_code=status.HTTP_202_ACCEPTED,
             summary="Send a prompt to the coding agent",
             description="Queues the prompt and returns immediately. Follow progress on `WS /api/v1/agent/{session_id}` "
             "or poll `GET /sessions/{session_id}/events`.")
async def send_message(session_id: uuid.UUID, body: MessageCreate, user: CurrentUser, sessions: SessionServiceDep,
                       agent: AgentServiceDep, ctx: CtxDep, files: FileServiceDep, workspaces: WorkspaceServiceDep,
                       projects: ProjectServiceDep) -> MessageAccepted:
    session = await sessions.get_owned(session_id, user.id)
    attachments = []
    if body.attachments and session.project_id:
        project = await projects.get_owned(session.project_id, user.id)
        ws = await workspaces.get_for_owner(user.id)
        attachments = resolve_attachments(files.sandbox(ws, project), body.attachments)
    command_id = await agent.send_message(user, session, body.content, ctx, attachments)
    return MessageAccepted(session_id=session.id, command_id=command_id, status="queued")


@router.post("/{session_id}/interrupt", response_model=SessionOut, summary="Interrupt the current agent turn")
async def interrupt_session(session_id: uuid.UUID, user: CurrentUser, sessions: SessionServiceDep,
                            agent: AgentServiceDep) -> SessionOut:
    session = await sessions.get_owned(session_id, user.id)
    await agent.interrupt(session)
    return _out(session, agent)


@router.post("/{session_id}/resume", response_model=SessionOut,
             summary="Resume a stopped or failed session from its Claude Code transcript")
async def resume_session(session_id: uuid.UUID, user: CurrentUser, sessions: SessionServiceDep,
                         agent: AgentServiceDep, ctx: CtxDep) -> SessionOut:
    session = await sessions.get_owned(session_id, user.id)
    return _out(await agent.resume(user, session, ctx), agent)


@router.post("/{session_id}/fork", response_model=SessionForkOut, status_code=status.HTTP_201_CREATED,
             summary="Start a new session with the conversation up to one message")
async def fork_session(session_id: uuid.UUID, body: SessionFork, user: CurrentUser, sessions: SessionServiceDep,
                       agent: AgentServiceDep, devices: DeviceServiceDep, ctx: CtxDep) -> SessionForkOut:
    source = await sessions.get_owned(session_id, user.id)
    if source.location == SessionLocation.LOCAL.value:
        DeviceService.ensure_local_access_allowed(user)
        if source.device_id:
            await devices.get_active_owned(source.device_id, user.id)
    forked, point = await agent.fork(user, source, body, ctx)
    return SessionForkOut(**_out(forked, agent).model_dump(), fork_point=point)


@router.post("/{session_id}/stop", response_model=SessionOut, summary="Stop the session and its runtime")
async def stop_session(session_id: uuid.UUID, user: CurrentUser, sessions: SessionServiceDep,
                       agent: AgentServiceDep, ctx: CtxDep) -> SessionOut:
    session = await sessions.get_owned(session_id, user.id)
    return _out(await agent.stop(user, session, ctx), agent)


@router.get("/{session_id}/events", response_model=list[SessionEventOut],
            summary="Persisted event history (replay after a sequence number)")
async def session_events(session_id: uuid.UUID, user: CurrentUser, sessions: SessionServiceDep, agent: AgentServiceDep,
                         after_sequence: int = Query(0, ge=0),
                         before_sequence: int | None = Query(None, ge=1),
                         latest: bool = Query(False),
                         limit: int = Query(500, ge=1, le=2000)) -> list[dict]:
    session = await sessions.get_owned(session_id, user.id)
    return await agent.event_history(session, after_sequence, limit, before=before_sequence, latest=latest)


@router.get("/{session_id}/approvals", response_model=list[ApprovalOut], summary="Tool approval requests")
async def list_approvals(session_id: uuid.UUID, user: CurrentUser, sessions: SessionServiceDep,
                         status_: ApprovalStatus | None = Query(None, alias="status")) -> list[ApprovalOut]:
    session = await sessions.get_owned(session_id, user.id)
    return [ApprovalOut.model_validate(a) for a in await sessions.approvals(session.id, status_)]


@router.post("/{session_id}/approvals/{approval_id}", response_model=ApprovalOut,
             summary="Approve or deny a pending tool call")
async def decide_approval(session_id: uuid.UUID, approval_id: uuid.UUID, body: ApprovalDecision, user: CurrentUser,
                          sessions: SessionServiceDep, agent: AgentServiceDep, ctx: CtxDep) -> ApprovalOut:
    session = await sessions.get_owned(session_id, user.id)
    approval = await agent.decide_approval(user, session, approval_id, body.decision == "approve", body.message, ctx)
    return ApprovalOut.model_validate(approval)
