"""per-user Claude key hint and hashed Laconic API key

Revision ID: c8e1a4b72f09
Revises: b7d3e9f14a28
Create Date: 2026-12-14 09:40:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "c8e1a4b72f09"
down_revision: str | None = "b7d3e9f14a28"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # Last four characters only. The real Claude key stays in the encrypted secret store.
    op.add_column("users", sa.Column("claude_key_hint", sa.String(length=4), nullable=True))
    op.add_column("users", sa.Column("lcn_key_hash", sa.String(length=64), nullable=True))
    op.add_column("users", sa.Column("lcn_key_prefix", sa.String(length=16), nullable=True))
    op.add_column("users", sa.Column("lcn_key_created_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("users", sa.Column("lcn_key_last_used_at", sa.DateTime(timezone=True), nullable=True))
    op.create_index("uq_users_lcn_key_hash", "users", ["lcn_key_hash"], unique=True)


def downgrade() -> None:
    op.drop_index("uq_users_lcn_key_hash", table_name="users")
    op.drop_column("users", "lcn_key_last_used_at")
    op.drop_column("users", "lcn_key_created_at")
    op.drop_column("users", "lcn_key_prefix")
    op.drop_column("users", "lcn_key_hash")
    op.drop_column("users", "claude_key_hint")
