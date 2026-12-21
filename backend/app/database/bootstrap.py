"""Create the application tables on a database that cannot replay the PostgreSQL migrations."""

from __future__ import annotations

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

from app.core.config import Settings
from app.models import Base

ALEMBIC_HEAD = "c8e1a4b72f09"


async def ensure_oracle_schema(engine: AsyncEngine, settings: Settings) -> None:
    if settings.db_type != "oracle":
        return
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        await conn.execute(
            text(
                "begin execute immediate 'create table alembic_version (version_num varchar2(32) not null)'; "
                "exception when others then if sqlcode != -955 then raise; end if; end;"
            )
        )
        existing = (await conn.execute(text("select count(*) from alembic_version"))).scalar_one()
        if not existing:
            await conn.execute(
                text("insert into alembic_version (version_num) values (:version)"),
                {"version": ALEMBIC_HEAD},
            )
