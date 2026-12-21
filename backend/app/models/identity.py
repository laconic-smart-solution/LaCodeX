"""Departments, users, roles and external API identities."""

from __future__ import annotations

import uuid
from datetime import datetime
from decimal import Decimal

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    false,
    func,
    text,
    true,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database.base import Base, Timestamps, UUIDPk
from app.database.types import UUID, JSONDoc
from app.models.enums import ClaudeEligibilityStatus, IdentityKind, check_in


class Department(UUIDPk, Timestamps, Base):
    __tablename__ = "departments"

    code: Mapped[str] = mapped_column(String(50), unique=True)
    name: Mapped[str] = mapped_column(String(200))
    description: Mapped[str | None] = mapped_column(Text)


class Role(UUIDPk, Timestamps, Base):
    __tablename__ = "roles"

    name: Mapped[str] = mapped_column(String(50), unique=True)
    description: Mapped[str | None] = mapped_column(Text)
    permissions: Mapped[list[str]] = mapped_column(JSONDoc, default=list)
    is_system: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())


class User(UUIDPk, Timestamps, Base):
    __tablename__ = "users"
    __table_args__ = (
        Index("uq_users_email_lower", text("lower(email)"), unique=True),
        CheckConstraint(check_in("claude_access_eligible", ClaudeEligibilityStatus), name="claude_eligible"),
    )

    employee_id: Mapped[str] = mapped_column(String(64), unique=True)
    username: Mapped[str] = mapped_column(String(100), unique=True)
    email: Mapped[str] = mapped_column(String(320))
    display_name: Mapped[str] = mapped_column(String(200))
    department_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID, ForeignKey("departments.id", ondelete="SET NULL"), index=True
    )
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default=true())
    # Subject identifier from the company SSO (set once SSO integration is enabled).
    external_subject: Mapped[str | None] = mapped_column(String(255), unique=True)
    auth_provider: Mapped[str] = mapped_column(String(50), default="dev", server_default="dev")
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    monthly_budget_usd: Mapped[Decimal | None] = mapped_column(Numeric(12, 4))
    # scrypt hash; NULL means the account cannot sign in with a password.
    password_hash: Mapped[str | None] = mapped_column(String(255))
    # Explicit compliance decision for local/proxy Claude access (never inferred from IP).
    claude_access_eligible: Mapped[str] = mapped_column(
        String(20), default=ClaudeEligibilityStatus.PENDING, server_default=ClaudeEligibilityStatus.PENDING.value
    )
    claude_eligibility_note: Mapped[str | None] = mapped_column(Text)
    claude_eligibility_updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    claude_eligibility_updated_by: Mapped[uuid.UUID | None] = mapped_column(
        UUID, ForeignKey("users.id", ondelete="SET NULL")
    )
    # Last four characters of the admin-set Claude key. The key itself is encrypted in the secret store.
    claude_key_hint: Mapped[str | None] = mapped_column(String(4))
    # SHA-256 of the Laconic API key. The raw ``lcn_…`` value is shown once and never stored.
    lcn_key_hash: Mapped[str | None] = mapped_column(String(64), unique=True)
    lcn_key_prefix: Mapped[str | None] = mapped_column(String(16))
    lcn_key_created_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    lcn_key_last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    profile: Mapped[dict] = mapped_column(JSONDoc, default=dict)

    department: Mapped[Department | None] = relationship(lazy="joined")
    roles: Mapped[list[Role]] = relationship(
        secondary="user_roles",
        primaryjoin="User.id == UserRole.user_id",
        secondaryjoin="Role.id == UserRole.role_id",
        lazy="selectin",
        viewonly=True,
    )

    @property
    def role_names(self) -> list[str]:
        return sorted(r.name for r in self.roles)

    @property
    def permissions(self) -> set[str]:
        return {p for r in self.roles for p in (r.permissions or [])}


class UserRole(UUIDPk, Base):
    __tablename__ = "user_roles"
    __table_args__ = (UniqueConstraint("user_id", "role_id"),)

    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID, ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    role_id: Mapped[uuid.UUID] = mapped_column(
        UUID, ForeignKey("roles.id", ondelete="CASCADE"), index=True
    )
    assigned_by: Mapped[uuid.UUID | None] = mapped_column(
        UUID, ForeignKey("users.id", ondelete="SET NULL"), index=True
    )
    assigned_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class ApiIdentity(UUIDPk, Timestamps, Base):
    """An identity at an external API (LiteLLM virtual key, GitHub App installation).

    Secret material is never stored here; ``secret_ref`` points into the
    configured SecretStore.
    """

    __tablename__ = "api_identities"
    __table_args__ = (
        CheckConstraint(check_in("kind", IdentityKind), name="kind"),
        UniqueConstraint("kind", "external_id"),
        Index(
            "uq_api_id_user_kind_active",
            "user_id",
            "kind",
            unique=True,
            postgresql_where=text("status = 'ACTIVE' AND user_id IS NOT NULL"),
        ).ddl_if(dialect="postgresql"),
        # Oracle 12.1 has no partial indexes. Rows that are not the active identity
        # produce NULL keys, and Oracle leaves all-NULL keys out of a unique index.
        Index(
            "uq_api_id_user_kind_ora",
            text("(CASE WHEN status = 'ACTIVE' AND user_id IS NOT NULL THEN user_id END)"),
            text("(CASE WHEN status = 'ACTIVE' AND user_id IS NOT NULL THEN kind END)"),
            unique=True,
        ).ddl_if(dialect="oracle"),
    )

    user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID, ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    kind: Mapped[str] = mapped_column(String(40))
    provider: Mapped[str] = mapped_column(String(40))
    external_id: Mapped[str] = mapped_column(String(255))
    key_alias: Mapped[str | None] = mapped_column(String(255))
    secret_ref: Mapped[str | None] = mapped_column(String(500))
    status: Mapped[str] = mapped_column(String(20), default="ACTIVE", server_default="ACTIVE")
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    metadata_: Mapped[dict] = mapped_column("metadata", JSONDoc, default=dict)


class Device(UUIDPk, Timestamps, Base):
    """A registered desktop installation authorized to run local coding sessions."""

    __tablename__ = "devices"
    __table_args__ = (
        Index("ix_devices_user_active", "user_id", "revoked_at"),
        UniqueConstraint("user_id", "fingerprint", name="uq_devices_user_fingerprint"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID, ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(String(200))
    platform: Mapped[str] = mapped_column(String(40))
    fingerprint: Mapped[str] = mapped_column(String(128))
    app_version: Mapped[str | None] = mapped_column(String(64))
    last_seen_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class DeviceToken(UUIDPk, Base):
    """Short-lived opaque token issued to a local desktop session for the LLM proxy.

    Only the SHA-256 hex digest is stored in PostgreSQL; the raw token is returned once.
    """

    __tablename__ = "device_tokens"
    __table_args__ = (
        Index("ix_dev_tokens_dev_revoked", "device_id", "revoked_at"),
        Index("ix_dev_tokens_user_session", "user_id", "session_id"),
    )

    device_id: Mapped[uuid.UUID] = mapped_column(
        UUID, ForeignKey("devices.id", ondelete="CASCADE"), index=True
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID, ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    session_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID, ForeignKey("coding_sessions.id", ondelete="CASCADE"), index=True
    )
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    token_prefix: Mapped[str] = mapped_column(String(16))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
