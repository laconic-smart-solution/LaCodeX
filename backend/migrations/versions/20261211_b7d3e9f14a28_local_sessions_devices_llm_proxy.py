"""local sessions, devices, device tokens, and claude eligibility

Revision ID: b7d3e9f14a28
Revises: a1c4e7b90d12
Create Date: 2026-12-11 17:10:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "b7d3e9f14a28"
down_revision: str | None = "a1c4e7b90d12"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # 1. Explicit compliance eligibility columns on users (never inferred from IP).
    op.add_column(
        "users",
        sa.Column("claude_access_eligible", sa.String(length=20), nullable=False, server_default="PENDING"),
    )
    op.add_column("users", sa.Column("claude_eligibility_note", sa.Text(), nullable=True))
    op.add_column("users", sa.Column("claude_eligibility_updated_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("users", sa.Column("claude_eligibility_updated_by", postgresql.UUID(as_uuid=True), nullable=True))
    op.create_foreign_key(
        "fk_users_claude_eligibility_updated_by_users",
        "users",
        "users",
        ["claude_eligibility_updated_by"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_check_constraint(
        "ck_users_claude_access_eligible",
        "users",
        "claude_access_eligible IN ('PENDING', 'APPROVED', 'DENIED')",
    )

    # 2. Devices table
    op.create_table(
        "devices",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("user_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("platform", sa.String(length=40), nullable=False),
        sa.Column("fingerprint", sa.String(length=128), nullable=False),
        sa.Column("app_version", sa.String(length=64), nullable=True),
        sa.Column("last_seen_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE", name="fk_devices_user_id_users"),
        sa.UniqueConstraint("user_id", "fingerprint", name="uq_devices_user_fingerprint"),
    )
    op.create_index("ix_devices_user_id", "devices", ["user_id"])
    op.create_index("ix_devices_user_active", "devices", ["user_id", "revoked_at"])

    # 3. Extend coding_sessions for local ("On this computer") sessions
    op.alter_column("coding_sessions", "project_id", existing_type=postgresql.UUID(as_uuid=True), nullable=True)
    op.add_column(
        "coding_sessions",
        sa.Column("location", sa.String(length=16), nullable=False, server_default="server"),
    )
    op.add_column("coding_sessions", sa.Column("local_folder", sa.String(length=1024), nullable=True))
    op.add_column("coding_sessions", sa.Column("device_id", postgresql.UUID(as_uuid=True), nullable=True))
    op.create_foreign_key(
        "fk_coding_sessions_device_id_devices",
        "coding_sessions",
        "devices",
        ["device_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_index("ix_coding_sessions_device_id", "coding_sessions", ["device_id"])
    op.create_check_constraint(
        "ck_coding_sessions_location",
        "coding_sessions",
        "location IN ('server', 'local')",
    )
    op.create_check_constraint(
        "ck_coding_sessions_server_requires_project",
        "coding_sessions",
        "(location = 'local') OR (project_id IS NOT NULL)",
    )

    # 4. Short-lived hashed device_tokens table
    op.create_table(
        "device_tokens",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("device_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("user_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("session_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("token_hash", sa.String(length=64), nullable=False),
        sa.Column("token_prefix", sa.String(length=16), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_used_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(["device_id"], ["devices.id"], ondelete="CASCADE", name="fk_device_tokens_device_id_devices"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE", name="fk_device_tokens_user_id_users"),
        sa.ForeignKeyConstraint(["session_id"], ["coding_sessions.id"], ondelete="CASCADE", name="fk_device_tokens_session_id_coding_sessions"),
        sa.UniqueConstraint("token_hash", name="uq_device_tokens_token_hash"),
    )
    op.create_index("ix_device_tokens_token_hash", "device_tokens", ["token_hash"], unique=True)
    op.create_index("ix_device_tokens_device_id", "device_tokens", ["device_id"])
    op.create_index("ix_device_tokens_user_id", "device_tokens", ["user_id"])
    op.create_index("ix_device_tokens_session_id", "device_tokens", ["session_id"])
    op.create_index("ix_device_tokens_device_revoked", "device_tokens", ["device_id", "revoked_at"])
    op.create_index("ix_device_tokens_user_session", "device_tokens", ["user_id", "session_id"])

    # 5. Grant local:sessions permission to SUPER_ADMIN, INFRA_ADMIN, DEVELOPER roles if not already present
    op.execute(
        sa.text(
            """
            UPDATE roles
            SET permissions = permissions || '["local:sessions"]'::jsonb
            WHERE name IN ('SUPER_ADMIN', 'INFRA_ADMIN', 'DEVELOPER')
              AND NOT (permissions @> '["local:sessions"]'::jsonb)
            """
        )
    )


def downgrade() -> None:
    op.execute(
        sa.text(
            """
            UPDATE roles
            SET permissions = permissions - 'local:sessions'
            WHERE permissions @> '["local:sessions"]'::jsonb
            """
        )
    )
    op.drop_table("device_tokens")
    op.drop_constraint("ck_coding_sessions_server_requires_project", "coding_sessions", type_="check")
    op.drop_constraint("ck_coding_sessions_location", "coding_sessions", type_="check")
    op.drop_index("ix_coding_sessions_device_id", table_name="coding_sessions")
    op.drop_constraint("fk_coding_sessions_device_id_devices", "coding_sessions", type_="foreignkey")
    op.drop_column("coding_sessions", "device_id")
    op.drop_column("coding_sessions", "local_folder")
    op.drop_column("coding_sessions", "location")
    op.alter_column("coding_sessions", "project_id", existing_type=postgresql.UUID(as_uuid=True), nullable=False)
    op.drop_table("devices")
    op.drop_constraint("ck_users_claude_access_eligible", "users", type_="check")
    op.drop_constraint("fk_users_claude_eligibility_updated_by_users", "users", type_="foreignkey")
    op.drop_column("users", "claude_eligibility_updated_by")
    op.drop_column("users", "claude_eligibility_updated_at")
    op.drop_column("users", "claude_eligibility_note")
    op.drop_column("users", "claude_access_eligible")
