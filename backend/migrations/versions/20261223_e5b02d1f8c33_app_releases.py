"""app releases

Revision ID: e5b02d1f8c33
Revises: d4a91c0e7b12
Create Date: 2026-12-23 15:20:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "e5b02d1f8c33"
down_revision: str | None = "d4a91c0e7b12"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "app_releases",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("version", sa.String(length=8), nullable=False),
        sa.Column("timezone", sa.String(length=64), nullable=False),
        sa.Column("released_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("developer_name", sa.String(length=200), nullable=False),
        sa.Column("git_sha", sa.String(length=64), nullable=True),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("version"),
    )
    op.execute(
        sa.text(
            "insert into app_releases (id, version, timezone, released_at, developer_name, git_sha) "
            "values ('7c2e1a90-4b6d-4f11-9c3a-2f8e6d1b0a44', '01.00.00', 'Asia/Bangkok', "
            "CURRENT_TIMESTAMP, 'thanthtooaung-coding', null)"
        )
    )


def downgrade() -> None:
    op.drop_table("app_releases")
