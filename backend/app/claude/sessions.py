"""ClaudeSessionService (persistence of coding sessions) and ClaudeAgentService (API facade)."""

from __future__ import annotations

import os
import sys
import uuid
from datetime import UTC, datetime
from decimal import Decimal
from pathlib import Path
from typing import Any

from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.audit.service import RequestContext, record_audit
from app.billing.credits import ensure_credit
from app.claude.attachments import prompt_with_attachments
from app.claude.events import ClaudeEventService, EventType
from app.claude.fork import copied_events, find_message, fork_point, fork_transcript
from app.claude.permissions import ClaudePermissionService
from app.claude.runtime import ClaudeRuntimeService
from app.core.config import Settings
from app.core.errors import ConflictError, NotFoundError, QuotaExceededError, ValidationFailedError
from app.models import ApprovalRequest, CodingSession, Project, SessionEvent, User, Workspace
from app.models.enums import ACTIVE_SESSION_STATUSES, ApprovalStatus, SessionLocation, SessionStatus
from app.runtime.provider import RuntimeProvider
from app.schemas.sessions import ForkPoint, LocalEventBatchIn, SessionCreate, SessionFork, SessionUpdate
from app.security.redaction import redact
from app.usage.running_total import TURN, cost_since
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


async def _running_total_to_turn(db: AsyncSession, session_id: uuid.UUID, type_: str, data: dict[str, Any]) -> None:
    """Older desktop apps send the cost of the whole chat so far after every turn."""
    await db.flush()
    last = await db.scalar(
        select(SessionEvent).where(SessionEvent.session_id == session_id, SessionEvent.type == EventType.USAGE)
        .order_by(SessionEvent.sequence.desc()).limit(1))
    seen = last.data if last else {}
    previous = seen.get("session_total_cost_usd")
    if previous is None and seen.get("cost_scope") != "turn":
        previous = seen.get("estimated_cost_usd")
    total = Decimal(str(data["estimated_cost_usd"]))
    if type_ == EventType.SESSION_COMPLETED:
        # Sent right after the usage event of the same turn, with the same total.
        if seen.get("cost_scope") != "turn" or previous is None or Decimal(str(previous)) != total:
            return
        turn = seen["estimated_cost_usd"]
    elif not total:
        turn = "0"  # a crash can report zeros; keep the last real total
        total = Decimal(str(previous or 0))
    else:
        turn = str(cost_since(None if previous is None else Decimal(str(previous)), total))
    data |= {"estimated_cost_usd": turn, "session_total_cost_usd": str(total), **TURN}


class ClaudeSessionService:
    def __init__(self, db: AsyncSession, settings: Settings) -> None:
        self.db = db
        self.settings = settings

    async def get_owned(self, session_id: uuid.UUID, user_id: uuid.UUID) -> CodingSession:
        session = await self.db.get(CodingSession, session_id)
        if not session or session.user_id != user_id or session.deleted_at is not None:
            raise NotFoundError("Session not found")
        return session

    async def list(self, user_id: uuid.UUID, *, project_id: uuid.UUID | None, status: str | None,
                   limit: int, offset: int) -> tuple[list[CodingSession], int]:
        stmt = select(CodingSession).where(CodingSession.user_id == user_id, CodingSession.deleted_at.is_(None))
        if project_id:
            stmt = stmt.where(CodingSession.project_id == project_id)
        if status:
            stmt = stmt.where(CodingSession.status == status)
        total = await self.db.scalar(select(func.count()).select_from(stmt.subquery()))
        rows = (await self.db.scalars(stmt.order_by(CodingSession.updated_at.desc()).limit(limit).offset(offset))).all()
        return list(rows), int(total or 0)

    async def create(self, user: User, workspace: Workspace, project: Project | None, data: SessionCreate,
                     ctx: RequestContext | None) -> CodingSession:
        model = data.model or self.settings.claude_default_model
        self._check_model(model)
        default_title = (
            Path(data.local_folder).name
            if data.location == SessionLocation.LOCAL.value and data.local_folder
            else "New session"
        )
        title = data.title or (data.initial_prompt or default_title).strip().splitlines()[0][:120] or "New session"
        session = CodingSession(
            user_id=user.id,
            workspace_id=workspace.id,
            project_id=project.id if project else None,
            location=data.location,
            local_folder=data.local_folder.strip() if data.local_folder else None,
            device_id=data.device_id,
            title=title,
            status=SessionStatus.CREATED,
            model=model,
            permission_mode=data.permission_mode,
        )
        self.db.add(session)
        await self.db.flush()
        await record_audit(
            self.db,
            "session.create",
            actor_id=user.id,
            resource_type="session",
            resource_id=session.id,
            details={
                "location": data.location,
                "project_id": str(project.id) if project else None,
                "device_id": str(data.device_id) if data.device_id else None,
                "model": model,
                "permission_mode": data.permission_mode,
            },
            context=ctx,
        )
        return session

    async def delete(self, user: User, session: CodingSession, ctx: RequestContext | None) -> None:
        """Hide the chat. The row stays, so its usage can still be traced and corrected."""
        await record_audit(
            self.db,
            "session.delete",
            actor_id=user.id,
            resource_type="session",
            resource_id=session.id,
            details={"location": session.location},
            context=ctx,
        )
        session.deleted_at = datetime.now(UTC)
        if session.status in ACTIVE_SESSION_STATUSES:
            # A hidden chat must not keep using one of the user's active places.
            session.status = SessionStatus.STOPPED
            session.ended_at = session.deleted_at
        await self.db.flush()

    async def ingest_local_events(
        self,
        user: User,
        session: CodingSession,
        batch: LocalEventBatchIn,
        ctx: RequestContext | None,
    ) -> tuple[int, int, int]:
        """Validate, redact, deduplicate, and persist a bounded batch of local agent events."""
        import json

        from app.models.enums import CostSource

        if session.location != SessionLocation.LOCAL.value:
            raise ConflictError("Batch event upload is only valid for local sessions")
        if len(batch.events) > self.settings.local_event_max_batch_size:
            raise ValidationFailedError(
                f"Batch exceeds maximum size of {self.settings.local_event_max_batch_size} events"
            )

        allowed_types = {
            EventType.SESSION_STATUS,
            EventType.USER_MESSAGE,
            EventType.SYSTEM,
            EventType.ASSISTANT_MESSAGE,
            EventType.THINKING,
            EventType.TOOL_CALL,
            EventType.TOOL_STATUS,
            EventType.TOOL_RESULT,
            EventType.PERMISSION_REQUEST,
            EventType.PERMISSION_RESOLVED,
            EventType.FILE_CHANGED,
            EventType.USAGE,
            EventType.ERROR,
            EventType.SESSION_COMPLETED,
        }

        meta = dict(session.runtime_metadata or {})
        seen_ids: list[str] = list(meta.get("ingested_client_event_ids") or [])
        seen_set = set(seen_ids)

        accepted = 0
        skipped = 0
        now = datetime.now(UTC)
        shell_tools = {"Bash", "PowerShell", "bash", "powershell", "terminal"}

        for ev in batch.events:
            if ev.type not in allowed_types:
                raise ValidationFailedError(f"Unsupported event type '{ev.type}'")
            if ev.client_event_id and ev.client_event_id in seen_set:
                skipped += 1
                continue

            raw_size = len(json.dumps(ev.data, default=str).encode("utf-8"))
            if raw_size > self.settings.local_event_max_payload_bytes:
                raise ValidationFailedError("Event payload exceeds size limit")

            # Keep the full answer within the validated payload limit. The default
            # redaction length is meant for diagnostics and cuts off long replies.
            if ev.type == EventType.ASSISTANT_MESSAGE:
                clean_data = redact(ev.data, max_str=self.settings.local_event_max_payload_bytes)
            else:
                clean_data = redact(ev.data)
            if ev.type == EventType.USAGE:
                # The secret filter masks any key containing "token". Restore only
                # integer counters, never credentials or arbitrary token fields.
                for key in ("input_tokens", "output_tokens", "cache_read_tokens", "cache_creation_tokens"):
                    count = ev.data.get(key)
                    if count is None:
                        clean_data.pop(key, None)
                    elif type(count) is int and 0 <= count < 2**63:
                        clean_data[key] = count
                    else:
                        raise ValidationFailedError(f"Invalid usage counter: {key}")

            # REST assigns a new event_id. Retain the desktop ID so a live event
            # that overlaps a history request is rendered and counted only once.
            clean_data.pop("client_event_id", None)
            if ev.client_event_id:
                clean_data["client_event_id"] = redact(ev.client_event_id)
            # Policy: do not persist shell command output by default unless explicitly permitted.
            if (
                ev.type == EventType.TOOL_RESULT
                and not self.settings.local_event_store_command_output
                and isinstance(clean_data, dict)
                and str(clean_data.get("name", "")) in shell_tools
            ):
                clean_data["content"] = "[command output omitted by retention policy]"
                clean_data["output_omitted"] = True

            if (ev.type in (EventType.USAGE, EventType.SESSION_COMPLETED) and isinstance(clean_data, dict)
                    and clean_data.get("cost_scope") != "turn" and clean_data.get("estimated_cost_usd") is not None):
                await _running_total_to_turn(self.db, session.id, ev.type, clean_data)

            seq = await self.db.scalar(
                update(CodingSession)
                .where(CodingSession.id == session.id)
                .values(last_sequence=CodingSession.last_sequence + 1, last_activity_at=now)
                .returning(CodingSession.last_sequence)
            )
            if seq is None:
                raise NotFoundError("Session not found")

            self.db.add(
                SessionEvent(
                    id=uuid.uuid4(),
                    session_id=session.id,
                    sequence=int(seq),
                    type=ev.type,
                    data=clean_data if isinstance(clean_data, dict) else {"value": clean_data},
                    created_at=ev.created_at or now,
                )
            )
            accepted += 1

            if ev.client_event_id:
                seen_ids.append(ev.client_event_id)
                seen_set.add(ev.client_event_id)

            # Mirror lightweight status, usage, and audit fields from local events
            if ev.type == EventType.SESSION_STATUS and isinstance(clean_data, dict):
                st = str(clean_data.get("status", ""))
                if st in {s.value for s in SessionStatus}:
                    session.status = st
                    if st == SessionStatus.RUNNING.value and session.started_at is None:
                        session.started_at = now
                    elif st == SessionStatus.STOPPED.value:
                        session.ended_at = now
            elif ev.type == EventType.PERMISSION_RESOLVED and isinstance(clean_data, dict):
                decision = str(clean_data.get("status", "")).upper()
                await record_audit(
                    self.db,
                    "permission.approve" if decision == "APPROVED" else "permission.deny",
                    actor_id=user.id,
                    resource_type="session",
                    resource_id=session.id,
                    details={
                        "location": "local",
                        "approval_id": clean_data.get("approval_id"),
                        "tool": clean_data.get("tool_name"),
                        "status": decision,
                    },
                    context=ctx,
                )
            elif ev.type == EventType.TOOL_CALL and isinstance(clean_data, dict):
                await record_audit(
                    self.db,
                    "local.tool_call",
                    actor_id=user.id,
                    resource_type="session",
                    resource_id=session.id,
                    details={
                        "tool": clean_data.get("name"),
                        "tool_use_id": clean_data.get("tool_use_id"),
                    },
                    context=ctx,
                )
            elif ev.type == EventType.SESSION_COMPLETED and isinstance(clean_data, dict):
                session.turn_count = int(session.turn_count or 0) + 1
            elif ev.type == EventType.USAGE and isinstance(clean_data, dict):
                in_tok = int(clean_data.get("input_tokens") or 0)
                out_tok = int(clean_data.get("output_tokens") or 0)
                cost = Decimal(str(clean_data.get("estimated_cost_usd") or 0))
                session.total_input_tokens = int(session.total_input_tokens or 0) + in_tok
                session.total_output_tokens = int(session.total_output_tokens or 0) + out_tok
                session.estimated_cost_usd = Decimal(session.estimated_cost_usd or 0) + cost
                ext_id = f"local:{session.id}:{ev.client_event_id or seq}"
                await UsageService(self.db, self.settings).record(
                    user_id=user.id,
                    workspace_id=session.workspace_id,
                    project_id=session.project_id,
                    session_id=session.id,
                    rows=[{
                        "model": str(clean_data.get("model") or session.model),
                        "input_tokens": in_tok,
                        "output_tokens": out_tok,
                        "cache_read_tokens": int(clean_data.get("cache_read_tokens") or 0),
                        "cache_creation_tokens": int(clean_data.get("cache_creation_tokens") or 0),
                        "estimated_cost_usd": cost,
                    }],
                    api_requests=int(clean_data.get("api_requests") or 1),
                    request_status="ok",
                    external_id=ext_id,
                    cost_source=CostSource.CLAUDE_CODE_ESTIMATE,
                )

        meta["ingested_client_event_ids"] = seen_ids[-2000:]
        session.runtime_metadata = meta
        await self.db.flush()
        await self.db.refresh(session)
        return accepted, skipped, int(session.last_sequence)

    def _check_model(self, model: str) -> None:
        if model not in self.settings.claude_allowed_models:
            raise ValidationFailedError("Model is not allowed", details={"allowed": self.settings.claude_allowed_models})

    async def update(self, session: CodingSession, data: SessionUpdate) -> CodingSession:
        values = data.model_dump(exclude_unset=True)
        if values.get("model") is None:
            values.pop("model", None)
        else:
            self._check_model(values["model"])
        for key, value in values.items():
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

    async def send_message(self, user: User, session: CodingSession, content: str, ctx: RequestContext | None,
                           attachments: list[dict[str, Any]] | None = None) -> uuid.UUID:
        attachments = attachments or []
        if session.location == SessionLocation.LOCAL.value:
            raise ConflictError(
                "Local sessions execute on the developer's computer, not on the server runner",
                code="LOCAL_SESSION_RUNS_ON_DEVICE",
            )
        if session.status == SessionStatus.STOPPED:
            raise ConflictError("Session is stopped; resume it first", code="SESSION_STOPPED")
        if session.status == SessionStatus.WAITING_FOR_APPROVAL:
            raise ConflictError("Session is waiting for an approval decision", code="APPROVAL_PENDING")
        await ensure_credit(self.db, user.id)
        budget = await UsageService(self.db, self.settings).budget_status(user)
        if budget["exceeded"]:
            raise QuotaExceededError("Monthly AI budget exhausted", code="BUDGET_EXCEEDED", details=budget)
        self.runtime.ensure_execution_allowed()
        await self.runtime_service.check_user_capacity(user.id, session.id)
        command_id = uuid.uuid4()
        await record_audit(self.db, "session.message", actor_id=user.id, resource_type="session",
                           resource_id=session.id, details={"chars": len(content), "attachments": len(attachments)}, context=ctx)
        await self.db.commit()
        # The prompt is session history (shown back to its owner), not audit data.
        shown = {"content": content, "command_id": str(command_id)}
        if attachments:
            shown["attachments"] = attachments
        await self.events.emit(session.id, EventType.USER_MESSAGE, shown)
        await self.runtime_service.dispatch(session.id, {"type": "user_message",
                                                         "content": prompt_with_attachments(content, attachments),
                                                         "command_id": str(command_id)})
        return command_id

    async def interrupt(self, session: CodingSession) -> None:
        await self.runtime_service.send_control(session.id, {"type": "interrupt"})

    async def set_permission_mode(self, session: CodingSession, mode: str) -> None:
        await self.runtime_service.send_control(session.id, {"type": "set_permission_mode", "mode": mode})

    async def set_model(self, session: CodingSession, model: str) -> None:
        await self.runtime_service.send_control(session.id, {"type": "set_model", "model": model})

    async def stop(self, user: User, session: CodingSession, ctx: RequestContext | None) -> CodingSession:
        if session.status == SessionStatus.STOPPED:
            return session
        if session.location == SessionLocation.SERVER.value:
            await self.runtime_service.send_control(session.id, {"type": "stop"})
        else:
            from app.devices.service import DeviceService

            await DeviceService(self.db, self.settings).revoke_for_session(session.id)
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
        if session.location == SessionLocation.LOCAL.value:
            return True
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

    async def fork(self, user: User, source: CodingSession, data: SessionFork,
                   ctx: RequestContext | None) -> tuple[CodingSession, ForkPoint]:
        """New session with the conversation up to one message. The original is only read."""
        events = list((await self.db.scalars(
            select(SessionEvent).where(SessionEvent.session_id == source.id).order_by(SessionEvent.sequence))).all())
        index = find_message(events, data.event_id)
        if index is None:
            raise NotFoundError("Message not found in this session")
        point = fork_point(events, index)

        local = source.location == SessionLocation.LOCAL.value
        meta = source.runtime_metadata or {}
        transcript: Path | None = None
        forked_id: str | None = None
        if not local:
            if source.sdk_session_id and self.resumable(source):
                transcript = os_path(transcript_path(Path(meta["claude_config_dir"]), Path(meta["cwd"]),
                                                     source.sdk_session_id))
                forked_id = await fork_transcript(transcript, source.sdk_session_id, meta["cwd"], point)
            if forked_id is None:
                raise ConflictError("Claude's memory of this message is no longer available, so it cannot be forked",
                                    code="NOT_FORKABLE")
        try:
            session = CodingSession(
                id=uuid.uuid4(), user_id=source.user_id, workspace_id=source.workspace_id, project_id=source.project_id,
                location=source.location, local_folder=source.local_folder, device_id=source.device_id,
                title=data.title or source.title, model=source.model, permission_mode=source.permission_mode,
                sdk_session_id=forked_id,
                runtime_metadata={k: v for k, v in meta.items() if k != "ingested_client_event_ids"},
            )
            copies = copied_events(events, index, session.id)
            session.turn_count = sum(e.type == EventType.SESSION_COMPLETED for e in copies)
            session.status = SessionStatus.COMPLETED if session.turn_count else SessionStatus.CREATED
            session.last_sequence = len(copies)
            session.last_activity_at = datetime.now(UTC)
            self.db.add(session)
            await self.db.flush()
            self.db.add_all(copies)
            await record_audit(self.db, "session.fork", actor_id=user.id, resource_type="session",
                               resource_id=session.id, details={"source_session_id": str(source.id),
                                                                "events": len(copies)}, context=ctx)
            await self.db.commit()
        except BaseException:
            if transcript and forked_id:
                transcript.with_name(f"{forked_id}.jsonl").unlink(missing_ok=True)
            raise
        await self.db.refresh(session)
        return session, point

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

    async def event_history(
        self,
        session: CodingSession,
        after: int,
        limit: int,
        *,
        before: int | None = None,
        latest: bool = False,
    ) -> list[dict[str, Any]]:
        return await self.events.history(
            session.id, after_sequence=after, before_sequence=before, latest=latest, limit=limit
        )
