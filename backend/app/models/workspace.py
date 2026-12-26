"""Workspaces, projects and repositories."""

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
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base, Timestamps, UUIDPk
from app.database.types import UUID, JSONDoc
from app.models.enums import WorkspaceStatus, check_in


class Workspace(UUIDPk, Timestamps, Base):
    __tablename__ = "workspaces"
    __table_args__ = (
        CheckConstraint(check_in("status", WorkspaceStatus), name="status"),
        CheckConstraint("storage_quota_mb > 0", name="quota_positive"),
        # Target for composite FKs that pin child rows to (workspace, owner).
        UniqueConstraint("id", "owner_id", name="uq_workspaces_id_owner"),
    )

    # One personal workspace per user in the initial implementation.
    owner_id: Mapped[uuid.UUID] = mapped_column(
        UUID, ForeignKey("users.id"), unique=True
    )
    slug: Mapped[str] = mapped_column(String(100), unique=True)
    status: Mapped[str] = mapped_column(String(20), default=WorkspaceStatus.PROVISIONING)
    storage_quota_mb: Mapped[int] = mapped_column(Integer)
    storage_used_bytes: Mapped[int] = mapped_column(BigInteger, default=0, server_default="0")
    cpu_limit: Mapped[Decimal] = mapped_column(Numeric(6, 2))
    memory_limit_mb: Mapped[int] = mapped_column(Integer)
    runtime_provider: Mapped[str] = mapped_column(String(40), default="local")
    last_started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_stopped_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_backup_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    config: Mapped[dict] = mapped_column(JSONDoc, default=dict)


class Project(UUIDPk, Timestamps, Base):
    __tablename__ = "projects"
    __table_args__ = (
        UniqueConstraint("workspace_id", "slug"),
        UniqueConstraint("id", "workspace_id", name="uq_projects_id_workspace"),
        ForeignKeyConstraint(
            ["workspace_id", "owner_id"],
            ["workspaces.id", "workspaces.owner_id"],
            ondelete="CASCADE",
            name="fk_projects_workspace_owner",
        ),
    )

    workspace_id: Mapped[uuid.UUID] = mapped_column(UUID, index=True)
    owner_id: Mapped[uuid.UUID] = mapped_column(UUID, index=True)
    name: Mapped[str] = mapped_column(String(200))
    slug: Mapped[str] = mapped_column(String(100))
    description: Mapped[str | None] = mapped_column(Text)
    # Project-level instructions appended to the Claude Code system prompt.
    instructions: Mapped[str | None] = mapped_column(Text)
    settings: Mapped[dict] = mapped_column(JSONDoc, default=dict)
    # Hidden, not erased: erasing the row would also erase its chats.
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class Repository(UUIDPk, Timestamps, Base):
    __tablename__ = "repositories"
    __table_args__ = (UniqueConstraint("project_id"),)

    project_id: Mapped[uuid.UUID] = mapped_column(
        UUID, ForeignKey("projects.id", ondelete="CASCADE")
    )
    provider: Mapped[str] = mapped_column(String(30), default="github")
    owner: Mapped[str] = mapped_column(String(200))
    name: Mapped[str] = mapped_column(String(200))
    full_name: Mapped[str] = mapped_column(String(400))
    clone_url: Mapped[str] = mapped_column(String(1000))
    default_branch: Mapped[str | None] = mapped_column(String(255))
    external_id: Mapped[str | None] = mapped_column(String(100))
    api_identity_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID, ForeignKey("api_identities.id", ondelete="SET NULL"), index=True
    )
    cloned_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    metadata_: Mapped[dict] = mapped_column("metadata", JSONDoc, default=dict)
