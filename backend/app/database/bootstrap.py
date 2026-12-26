"""Create the application tables on a database that cannot replay the PostgreSQL migrations."""

from __future__ import annotations

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

from app.billing.pricing import rename_brand, seed_pricing
from app.core.config import Settings
from app.models import Base

ALEMBIC_HEAD = "e91b7d30c5fa"

_VERSION_TABLE = text("select count(*) from user_tables where table_name = 'ALEMBIC_VERSION'")
_VERSION = text("select max(version_num) from alembic_version")
_CREATE_VERSION = text(
    "begin execute immediate 'create table alembic_version (version_num varchar2(32) not null)'; "
    "exception when others then if sqlcode != -955 then raise; end if; end;"
)
_CLEAR_VERSION = text("delete from alembic_version")
_STAMP_VERSION = text("insert into alembic_version (version_num) values (:version)")


def oracle_revision(connection) -> str | None:
    """Current stamped revision, or None when Oracle has no version table yet."""
    if not connection.execute(_VERSION_TABLE).scalar_one():
        return None
    version = connection.execute(_VERSION).scalar()
    return str(version) if version else None


def apply_oracle_schema(connection) -> bool:
    """Create missing Oracle tables. Returns True when the stamp was already current.

    ``create_all`` asks Oracle about every table, index, and constraint. On this
    database that check takes many minutes, so a deploy that is already stamped
    at the current revision does not repeat it.
    """
    if oracle_revision(connection) == ALEMBIC_HEAD:
        return True
    Base.metadata.create_all(connection)
    # create_all only handles missing tables, not new columns on existing ones.
    if connection.execute(text(
        "select count(*) from user_tab_columns where table_name = 'BILLING_PAYMENTS' and column_name = 'TIMEZONE'"
    )).scalar_one() == 0:
        connection.execute(text("alter table billing_payments add (timezone varchar2(64 char))"))
    for table in ("coding_sessions", "projects"):
        if connection.execute(text(
            "select count(*) from user_tab_columns where table_name = :name and column_name = 'DELETED_AT'"
        ), {"name": table.upper()}).scalar_one() == 0:
            connection.execute(text(f"alter table {table} add (deleted_at timestamp with time zone)"))
    seed_pricing(connection)
    rename_brand(connection)
    connection.execute(_CREATE_VERSION)
    connection.execute(_CLEAR_VERSION)
    connection.execute(_STAMP_VERSION, {"version": ALEMBIC_HEAD})
    return False


async def ensure_oracle_schema(engine: AsyncEngine, settings: Settings) -> None:
    if settings.db_type != "oracle":
        return
    async with engine.begin() as conn:
        await conn.run_sync(apply_oracle_schema)
