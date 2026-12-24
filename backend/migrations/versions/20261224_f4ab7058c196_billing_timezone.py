"""Record the time zone of credit transactions."""

import sqlalchemy as sa
from alembic import op

revision = "f4ab7058c196"
down_revision = "e5b02d1f8c33"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("billing_payments", sa.Column("timezone", sa.String(64), nullable=True))


def downgrade() -> None:
    op.drop_column("billing_payments", "timezone")
