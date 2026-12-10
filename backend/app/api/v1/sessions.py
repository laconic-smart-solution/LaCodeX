from __future__ import annotations

import uuid

from fastapi import APIRouter, Query, status

from app.api.deps import (
    AgentServiceDep,
    CtxDep,
    CurrentUser,
    DbDep,
    ProjectServiceDep,
    SessionServiceDep,
    WorkspaceServiceDep,
)
from app.claude.sessions import ClaudeAgentService
from app.models import CodingSession
from app.models.enums import ApprovalStatus, SessionStatus
from app.schemas.common import ERROR_RESPONSES, Page
from app.schemas.sessions import (
    ApprovalDecision,
    ApprovalOut,
    MessageAccepted,
    MessageCreate,
    SessionCreate,
    SessionEventOut,
    SessionOut,
    SessionUpdate,
)

router = APIRouter(prefix="/sessions", tags=["sessions"], responses=ERROR_RESPONSES)


def _out(session: CodingSession, agent: ClaudeAgentService) -> SessionOut:
    out = SessionOut.model_validate(session)
    out.resumable = agent.resumable(session) or (not session.sdk_session_id)
    return out


@router.post("", response_model=SessionOut, status_code=status.HTTP_201_CREATED,
             summary="Create a coding session (optionally sending the first prompt)")
async def create_session(body: SessionCreate, user: CurrentUser, db: DbDep, workspaces: WorkspaceServiceDep,
                         projects: ProjectServiceDep, sessions: SessionServiceDep, agent: AgentServiceDep,
                         ctx: CtxDep) -> SessionOut:
    project = await projects.get_owned(body.project_id, user.id)
    ws = await workspaces.get_for_owner(user.id)
    await workspaces.ensure_running(ws)
    session = await sessions.create(user, ws, project, body, ctx)
    await db.commit()
    if body.initial_prompt:
        await agent.send_message(user, session, body.initial_prompt, ctx)
        await db.refresh(session)
    return _out(session, agent)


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


@router.patch("/{session_id}", response_model=SessionOut, summary="Rename a session or change its permission mode")
async def update_session(session_id: uuid.UUID, body: SessionUpdate, user: CurrentUser, sessions: SessionServiceDep,
                         agent: AgentServiceDep, db: DbDep) -> SessionOut:
    session = await sessions.get_owned(session_id, user.id)
    session = await sessions.update(session, body)
    await db.commit()
    if body.permission_mode:
        await agent.set_permission_mode(session, body.permission_mode)
    return _out(session, agent)


@router.post("/{session_id}/messages", response_model=MessageAccepted, status_code=status.HTTP_202_ACCEPTED,
             summary="Send a prompt to the coding agent",
             description="Queues the prompt and returns immediately. Follow progress on `WS /api/v1/agent/{session_id}` "
             "or poll `GET /sessions/{session_id}/events`.")
async def send_message(session_id: uuid.UUID, body: MessageCreate, user: CurrentUser, sessions: SessionServiceDep,
                       agent: AgentServiceDep, ctx: CtxDep) -> MessageAccepted:
    session = await sessions.get_owned(session_id, user.id)
    command_id = await agent.send_message(user, session, body.content, ctx)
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


@router.post("/{session_id}/stop", response_model=SessionOut, summary="Stop the session and its runtime")
async def stop_session(session_id: uuid.UUID, user: CurrentUser, sessions: SessionServiceDep,
                       agent: AgentServiceDep, ctx: CtxDep) -> SessionOut:
    session = await sessions.get_owned(session_id, user.id)
    return _out(await agent.stop(user, session, ctx), agent)


@router.get("/{session_id}/events", response_model=list[SessionEventOut],
            summary="Persisted event history (replay after a sequence number)")
async def session_events(session_id: uuid.UUID, user: CurrentUser, sessions: SessionServiceDep, agent: AgentServiceDep,
                         after_sequence: int = Query(0, ge=0), limit: int = Query(500, ge=1, le=2000)) -> list[dict]:
    session = await sessions.get_owned(session_id, user.id)
    return await agent.event_history(session, after_sequence, limit)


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
