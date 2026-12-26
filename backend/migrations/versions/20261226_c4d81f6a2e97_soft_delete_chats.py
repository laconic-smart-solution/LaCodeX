"""Hide deleted chats and projects instead of erasing them, so usage stays linked to its chat."""

import sqlalchemy as sa
from alembic import op

revision = "c4d81f6a2e97"
down_revision = "a7c3e19d5b42"
branch_labels = None
depends_on = None


def upgrade() -> None:
    for table in ("coding_sessions", "projects"):
        op.add_column(table, sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    for table in ("projects", "coding_sessions"):
        op.drop_column(table, "deleted_at")
