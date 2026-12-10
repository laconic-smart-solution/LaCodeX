"""ClaudeSessionService (persistence of coding sessions) and ClaudeAgentService (API facade)."""

from __future__ import annotations

import os
import sys
import uuid
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.audit.service import RequestContext, record_audit
from app.claude.events import ClaudeEventService, EventType
from app.claude.permissions import ClaudePermissionService
from app.claude.runtime import ClaudeRuntimeService
from app.core.config import Settings
from app.core.errors import ConflictError, NotFoundError, QuotaExceededError, ValidationFailedError
from app.models import ApprovalRequest, CodingSession, Project, User, Workspace
from app.models.enums import ACTIVE_SESSION_STATUSES, ApprovalStatus, SessionStatus
from app.runtime.provider import RuntimeProvider
from app.schemas.sessions import SessionCreate, SessionUpdate
from app.usage.service import UsageService


def transcript_path(claude_config_dir: Path, cwd: Path, sdk_session_id: str) -> Path:
    """Where Claude Code stores a conversation transcript (needed for resume)."""
    from claude_agent_sdk import project_key_for_directory

    return claude_config_dir / "projects" / project_key_for_directory(str(cwd)) / f"{sdk_session_id}.jsonl"


EXTENDED_PREFIX = "\\\\?\\"  # Win32 extended-length path prefix (backslash backslash ? backslash)


def os_path(path: Path) -> Path:
    """Path usable by Python file APIs even beyond Windows' 260-character MAX_PATH.

    Claude Code writes transcripts to ``<config>/projects/<cwd as key>/<id>.jsonl``, which roughly
    doubles the project path's length. The CLI handles long paths; Python only does when the
    ``LongPathsEnabled`` system policy is on, so use the extended-length form (``EXTENDED_PREFIX``).
    """
    if sys.platform != "win32":
        return path
    text = os.path.normpath(str(path.absolute()))
    if len(text) < 248 or text.startswith(EXTENDED_PREFIX) or text.startswith("\\\\"):
        return path
    return Path(EXTENDED_PREFIX + text)


class ClaudeSessionService:
    def __init__(self, db: AsyncSession, settings: Settings) -> None:
        self.db = db
        self.settings = settings

    async def get_owned(self, session_id: uuid.UUID, user_id: uuid.UUID) -> CodingSession:
        session = await self.db.get(CodingSession, session_id)
        if not session or session.user_id != user_id:
            raise NotFoundError("Session not found")
        return session

    async def list(self, user_id: uuid.UUID, *, project_id: uuid.UUID | None, status: str | None,
                   limit: int, offset: int) -> tuple[list[CodingSession], int]:
        stmt = select(CodingSession).where(CodingSession.user_id == user_id)
        if project_id:
            stmt = stmt.where(CodingSession.project_id == project_id)
        if status:
            stmt = stmt.where(CodingSession.status == status)
        total = await self.db.scalar(select(func.count()).select_from(stmt.subquery()))
        rows = (await self.db.scalars(stmt.order_by(CodingSession.updated_at.desc()).limit(limit).offset(offset))).all()
        return list(rows), int(total or 0)

    async def create(self, user: User, workspace: Workspace, project: Project, data: SessionCreate,
                     ctx: RequestContext | None) -> CodingSession:
        model = data.model or self.settings.claude_default_model
        if model not in self.settings.claude_allowed_models:
            raise ValidationFailedError("Model is not allowed", details={"allowed": self.settings.claude_allowed_models})
        title = data.title or (data.initial_prompt or "New session").strip().splitlines()[0][:120] or "New session"
        session = CodingSession(user_id=user.id, workspace_id=workspace.id, project_id=project.id, title=title,
                                status=SessionStatus.CREATED, model=model, permission_mode=data.permission_mode)
        self.db.add(session)
        await self.db.flush()
        await record_audit(self.db, "session.create", actor_id=user.id, resource_type="session",
                           resource_id=session.id, details={"project_id": str(project.id), "model": model,
                                                            "permission_mode": data.permission_mode}, context=ctx)
        return session

    async def update(self, session: CodingSession, data: SessionUpdate) -> CodingSession:
        for key, value in data.model_dump(exclude_unset=True).items():
            setattr(session, key, value)
        await self.db.flush()
        await self.db.refresh(session)
        return session

    async def approvals(self, session_id: uuid.UUID, status: str | None) -> list[ApprovalRequest]:
        stmt = select(ApprovalRequest).where(ApprovalRequest.session_id == session_id)
        if status:
            stmt = stmt.where(ApprovalRequest.status == status)
        return list((await self.db.scalars(stmt.order_by(ApprovalRequest.created_at.desc()).limit(200))).all())


class ClaudeAgentService:
    """Operations the API performs on a session's coding agent."""

    def __init__(self, db: AsyncSession, settings: Settings, runtime_service: ClaudeRuntimeService,
                 events: ClaudeEventService, permissions: ClaudePermissionService, runtime: RuntimeProvider) -> None:
        self.db = db
        self.settings = settings
        self.runtime_service = runtime_service
        self.events = events
        self.permissions = permissions
        self.runtime = runtime

    async def send_message(self, user: User, session: CodingSession, content: str,
                           ctx: RequestContext | None) -> uuid.UUID:
        if session.status == SessionStatus.STOPPED:
            raise ConflictError("Session is stopped; resume it first", code="SESSION_STOPPED")
        if session.status == SessionStatus.WAITING_FOR_APPROVAL:
            raise ConflictError("Session is waiting for an approval decision", code="APPROVAL_PENDING")
        budget = await UsageService(self.db, self.settings).budget_status(user)
        if budget["exceeded"]:
            raise QuotaExceededError("Monthly AI budget exhausted", code="BUDGET_EXCEEDED", details=budget)
        self.runtime.ensure_execution_allowed()
        await self.runtime_service.check_user_capacity(user.id, session.id)
        command_id = uuid.uuid4()
        await record_audit(self.db, "session.message", actor_id=user.id, resource_type="session",
                           resource_id=session.id, details={"chars": len(content)}, context=ctx)
        await self.db.commit()
        # The prompt is session history (shown back to its owner), not audit data.
        await self.events.emit(session.id, EventType.USER_MESSAGE, {"content": content, "command_id": str(command_id)})
        await self.runtime_service.dispatch(session.id, {"type": "user_message", "content": content,
                                                         "command_id": str(command_id)})
        return command_id

    async def interrupt(self, session: CodingSession) -> None:
        await self.runtime_service.send_control(session.id, {"type": "interrupt"})

    async def set_permission_mode(self, session: CodingSession, mode: str) -> None:
        await self.runtime_service.send_control(session.id, {"type": "set_permission_mode", "mode": mode})

    async def stop(self, user: User, session: CodingSession, ctx: RequestContext | None) -> CodingSession:
        if session.status == SessionStatus.STOPPED:
            return session
        await self.runtime_service.send_control(session.id, {"type": "stop"})
        session.status = SessionStatus.STOPPED
        session.ended_at = datetime.now(UTC)
        await record_audit(self.db, "session.stop", actor_id=user.id, resource_type="session",
                           resource_id=session.id, context=ctx)
        await self.db.commit()
        await self.db.refresh(session)
        await self.permissions.cancel_pending(session.id)
        await self.events.emit(session.id, EventType.SESSION_STATUS, {"status": SessionStatus.STOPPED.value})
        return session

    def resumable(self, session: CodingSession) -> bool:
        meta = session.runtime_metadata or {}
        if not session.sdk_session_id or not meta.get("cwd") or not meta.get("claude_config_dir"):
            return False
        try:
            return os_path(transcript_path(Path(meta["claude_config_dir"]), Path(meta["cwd"]),
                                           session.sdk_session_id)).is_file()
        except Exception:
            return False

    async def resume(self, user: User, session: CodingSession, ctx: RequestContext | None) -> CodingSession:
        if session.status in ACTIVE_SESSION_STATUSES:
            raise ConflictError("Session is already active")
        if session.sdk_session_id and not self.resumable(session):
            raise ConflictError("The conversation transcript for this session is no longer available",
                                code="NOT_RESUMABLE")
        await self.runtime_service.check_user_capacity(user.id, session.id)
        new_status = SessionStatus.COMPLETED if session.turn_count else SessionStatus.CREATED
        await self.db.execute(update(CodingSession).where(CodingSession.id == session.id).values(
            status=new_status, ended_at=None, error_message=None))
        await record_audit(self.db, "session.resume", actor_id=user.id, resource_type="session",
                           resource_id=session.id, details={"sdk_session": bool(session.sdk_session_id)}, context=ctx)
        await self.db.commit()
        await self.db.refresh(session)
        await self.events.emit(session.id, EventType.SESSION_STATUS, {"status": new_status.value, "resumed": True})
        return session

    async def decide_approval(self, user: User, session: CodingSession, approval_id: uuid.UUID, approve: bool,
                              message: str | None, ctx: RequestContext | None) -> ApprovalRequest:
        approval = await self.db.get(ApprovalRequest, approval_id)
        if not approval or approval.session_id != session.id:
            raise NotFoundError("Approval request not found")
        if approval.status != ApprovalStatus.PENDING:
            raise ConflictError("Approval request was already decided", details={"status": approval.status})
        result = await self.permissions.decide(approval_id, approve, user.id, message)
        await record_audit(self.db, "permission.approve" if approve else "permission.deny", actor_id=user.id,
                           resource_type="approval", resource_id=approval_id,
                           details={"session_id": str(session.id), "tool": approval.tool_name,
                                    "risk": approval.risk_level}, context=ctx)
        await self.db.commit()
        await self.runtime_service.send_control(session.id, {"type": "approval_decision",
                                                             "approval_id": str(approval_id)})
        return result

    async def event_history(self, session: CodingSession, after: int, limit: int) -> list[dict[str, Any]]:
        return await self.events.history(session.id, after_sequence=after, limit=limit)
