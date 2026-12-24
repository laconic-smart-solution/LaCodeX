"""Store the pricing page text, plans and prices."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

from app.billing.pricing import DEFAULTS

revision = "a7c3e19d5b42"
down_revision = "f4ab7058c196"
branch_labels = None
depends_on = None


def upgrade() -> None:
    table = op.create_table(
        "pricing_sections",
        sa.Column("section", sa.String(20), nullable=False),
        sa.Column("content", sa.JSON().with_variant(postgresql.JSONB(), "postgresql"), nullable=False),
        sa.Column("updated_by", sa.UUID(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(["updated_by"], ["users.id"]),
        sa.PrimaryKeyConstraint("section"),
    )
    op.bulk_insert(table, [{"section": name, "content": content} for name, content in DEFAULTS.items()])


def downgrade() -> None:
    op.drop_table("pricing_sections")
