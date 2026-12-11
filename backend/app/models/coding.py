"""Coding sessions, their event log and tool-approval requests."""

from __future__ import annotations

import uuid
from datetime import datetime
from decimal import Decimal

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base, Timestamps, UUIDPk
from app.models.enums import ApprovalStatus, SessionLocation, SessionStatus, check_in


class CodingSession(UUIDPk, Timestamps, Base):
    __tablename__ = "coding_sessions"
    __table_args__ = (
        CheckConstraint(check_in("status", SessionStatus), name="status"),
        CheckConstraint(check_in("location", SessionLocation), name="location"),
        CheckConstraint(
            "(location = 'local') OR (project_id IS NOT NULL)",
            name="server_requires_project",
        ),
        # A session must belong to its owning developer's workspace ...
        ForeignKeyConstraint(
            ["workspace_id", "user_id"],
            ["workspaces.id", "workspaces.owner_id"],
            ondelete="CASCADE",
            name="fk_coding_sessions_workspace_owner",
        ),
        # ... and to a project inside that same workspace (when project_id is set).
        ForeignKeyConstraint(
            ["project_id", "workspace_id"],
            ["projects.id", "projects.workspace_id"],
            ondelete="CASCADE",
            name="fk_coding_sessions_project_workspace",
        ),
        Index("ix_coding_sessions_user_status", "user_id", "status"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), index=True)
    workspace_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), index=True)
    project_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), index=True, nullable=True)
    location: Mapped[str] = mapped_column(
        String(16), default=SessionLocation.SERVER, server_default=SessionLocation.SERVER.value
    )
    local_folder: Mapped[str | None] = mapped_column(String(1024))
    device_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("devices.id", ondelete="SET NULL"), index=True
    )
    title: Mapped[str] = mapped_column(String(300))
    status: Mapped[str] = mapped_column(String(30), default=SessionStatus.CREATED)
    model: Mapped[str] = mapped_column(String(100))
    permission_mode: Mapped[str] = mapped_column(String(30), default="default")
    # Claude Code's own conversation id, required to resume the transcript.
    sdk_session_id: Mapped[str | None] = mapped_column(String(100), index=True)
    last_sequence: Mapped[int] = mapped_column(BigInteger, default=0, server_default="0")
    turn_count: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    total_input_tokens: Mapped[int] = mapped_column(BigInteger, default=0, server_default="0")
    total_output_tokens: Mapped[int] = mapped_column(BigInteger, default=0, server_default="0")
    estimated_cost_usd: Mapped[Decimal] = mapped_column(Numeric(14, 6), default=0, server_default="0")
    error_message: Mapped[str | None] = mapped_column(Text)
    # cwd, CLAUDE_CONFIG_DIR, runtime provider, CLI version ... needed to resume.
    runtime_metadata: Mapped[dict] = mapped_column(JSONB, default=dict, server_default=text("'{}'::jsonb"))
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_activity_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class SessionEvent(UUIDPk, Base):
    __tablename__ = "session_events"
    __table_args__ = (UniqueConstraint("session_id", "sequence"),)

    session_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("coding_sessions.id", ondelete="CASCADE"), index=True
    )
    sequence: Mapped[int] = mapped_column(BigInteger)
    type: Mapped[str] = mapped_column(String(50))
    data: Mapped[dict] = mapped_column(JSONB, default=dict, server_default=text("'{}'::jsonb"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class ApprovalRequest(UUIDPk, Base):
    __tablename__ = "approval_requests"
    __table_args__ = (
        CheckConstraint(check_in("status", ApprovalStatus), name="status"),
        Index("ix_approval_requests_session_status", "session_id", "status"),
    )

    session_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("coding_sessions.id", ondelete="CASCADE"), index=True
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    tool_name: Mapped[str] = mapped_column(String(100))
    tool_use_id: Mapped[str | None] = mapped_column(String(100))
    tool_input: Mapped[dict] = mapped_column(JSONB, default=dict)
    risk_level: Mapped[str] = mapped_column(String(20))
    reason: Mapped[str | None] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(20), default=ApprovalStatus.PENDING)
    decided_by: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), index=True
    )
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    decision_message: Mapped[str | None] = mapped_column(Text)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
