"""ClaudeEventService: sequenced, persisted session events fanned out via the broker.

Persisted events get a per-session monotonically increasing ``sequence``
(allocated atomically in PostgreSQL) so clients can reconnect and replay
everything after the last sequence they saw. ``text_delta`` and ``thinking_delta`` events are
ephemeral: live-streamed for responsiveness, never persisted (the complete
text arrives in the following ``assistant_message`` or ``thinking`` event).
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import select, update

from app.core.redis import Broker
from app.database.session import Database
from app.models import CodingSession, SessionEvent


class EventType:
    SESSION_STATUS = "session_status"
    USER_MESSAGE = "user_message"
    SYSTEM = "system"
    ASSISTANT_MESSAGE = "assistant_message"
    TEXT_DELTA = "text_delta"
    THINKING_DELTA = "thinking_delta"
    THINKING = "thinking"
    TOOL_CALL = "tool_call"
    TOOL_STATUS = "tool_status"
    TOOL_RESULT = "tool_result"
    PERMISSION_REQUEST = "permission_request"
    PERMISSION_RESOLVED = "permission_resolved"
    FILE_CHANGED = "file_changed"
    USAGE = "usage"
    ERROR = "error"
    SESSION_COMPLETED = "session_completed"


EPHEMERAL_TYPES = {EventType.TEXT_DELTA, EventType.THINKING_DELTA}


async def update_session_status(db: Any, session_id: uuid.UUID, status: str, **extra: Any) -> str | None:
    """Set a session's status and return the previous one (row-locked, so concurrent changes are serialized)."""
    prev = await db.scalar(select(CodingSession.status).where(CodingSession.id == session_id).with_for_update())
    await db.execute(update(CodingSession).where(CodingSession.id == session_id).values(status=status, **extra))
    return prev


def events_channel(session_id: uuid.UUID | str) -> str:
    return f"session:{session_id}:events"


def envelope(event_id: uuid.UUID, session_id: uuid.UUID, sequence: int | None, type_: str,
             data: dict[str, Any], created_at: datetime) -> dict[str, Any]:
    return {
        "event_id": str(event_id),
        "session_id": str(session_id),
        "sequence": sequence,
        "type": type_,
        "data": data,
        "created_at": created_at.isoformat(),
        "ephemeral": sequence is None,
    }


class ClaudeEventService:
    def __init__(self, database: Database, broker: Broker) -> None:
        self.database = database
        self.broker = broker

    async def emit(self, session_id: uuid.UUID, type_: str, data: dict[str, Any]) -> dict[str, Any]:
        now = datetime.now(UTC)
        event_id = uuid.uuid4()
        if type_ in EPHEMERAL_TYPES:
            env = envelope(event_id, session_id, None, type_, data, now)
        else:
            async with self.database.session() as db:
                seq = await db.scalar(
                    update(CodingSession)
                    .where(CodingSession.id == session_id)
                    .values(last_sequence=CodingSession.last_sequence + 1, last_activity_at=now)
                    .returning(CodingSession.last_sequence)
                )
                if seq is None:
                    raise LookupError(f"session {session_id} not found")
                db.add(SessionEvent(id=event_id, session_id=session_id, sequence=seq, type=type_, data=data,
                                    created_at=now))
            env = envelope(event_id, session_id, int(seq), type_, data, now)
        await self.broker.publish(events_channel(session_id), env)
        return env

    async def history(
        self,
        session_id: uuid.UUID,
        *,
        after_sequence: int = 0,
        before_sequence: int | None = None,
        latest: bool = False,
        limit: int = 500,
    ) -> list[dict[str, Any]]:
        async with self.database.session() as db:
            stmt = select(SessionEvent).where(SessionEvent.session_id == session_id)
            if latest or before_sequence is not None:
                if before_sequence is not None:
                    stmt = stmt.where(SessionEvent.sequence < before_sequence)
                rows = list((await db.scalars(stmt.order_by(SessionEvent.sequence.desc()).limit(limit))).all())
                rows.reverse()
            else:
                rows = (await db.scalars(
                    stmt.where(SessionEvent.sequence > after_sequence)
                    .order_by(SessionEvent.sequence)
                    .limit(limit)
                )).all()
        return [envelope(r.id, r.session_id, r.sequence, r.type, r.data, r.created_at) for r in rows]
