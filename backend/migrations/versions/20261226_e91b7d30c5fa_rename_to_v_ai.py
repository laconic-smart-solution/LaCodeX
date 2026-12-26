"""Show the new product name, V Ai, in the saved pricing page text."""

from alembic import op

from app.billing.pricing import rename_brand

revision = "e91b7d30c5fa"
down_revision = "c4d81f6a2e97"
branch_labels = None
depends_on = None


def upgrade() -> None:
    rename_brand(op.get_bind())


def downgrade() -> None:
    # Text an admin saved after the rename cannot be told apart, so it is left as it is.
    pass
