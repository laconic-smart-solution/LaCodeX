"""user password hash

Revision ID: a1c4e7b90d12
Revises: f2229a27fa46
Create Date: 2026-12-11 12:00:00
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = 'a1c4e7b90d12'
down_revision: str | None = 'f2229a27fa46'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # Nullable, so a backend that does not know the column yet keeps working.
    op.add_column('users', sa.Column('password_hash', sa.String(length=255), nullable=True))


def downgrade() -> None:
    op.drop_column('users', 'password_hash')
