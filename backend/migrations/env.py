"""Alembic environment: migrates the application schema (settings.db_schema)."""

from __future__ import annotations

import asyncio
from logging.config import fileConfig

from alembic import context
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine

from app.core.config import get_settings
from app.database.session import build_url
from app.models import Base

config = context.config
if config.config_file_name:
    fileConfig(config.config_file_name)

settings = get_settings()
# Allows tests to migrate an isolated schema: alembic -x schema=laconic_test upgrade head
SCHEMA = context.get_x_argument(as_dictionary=True).get("schema", settings.db_schema)
target_metadata = Base.metadata


def _configure(connection) -> None:
    context.configure(
        connection=connection,
        target_metadata=target_metadata,
        version_table_schema=SCHEMA,
        compare_type=True,
        include_object=lambda obj, name, type_, reflected, compare_to: not (type_ == "table" and name == "alembic_version"),
    )


def do_run(connection) -> None:
    if settings.db_type == "oracle":
        from app.database.bootstrap import ALEMBIC_HEAD
        from app.models import Base

        Base.metadata.create_all(connection)
        connection.execute(text(
            "begin execute immediate 'create table alembic_version (version_num varchar2(32) not null)'; "
            "exception when others then if sqlcode != -955 then raise; end if; end;"
        ))
        count = connection.execute(text("select count(*) from alembic_version")).scalar_one()
        if not count:
            connection.execute(text("insert into alembic_version (version_num) values (:version)"),
                               {"version": ALEMBIC_HEAD})
        connection.commit()
        return
    connection.execute(text(f'CREATE SCHEMA IF NOT EXISTS "{SCHEMA}"'))
    connection.execute(text(f'SET search_path TO "{SCHEMA}"'))
    connection.commit()
    _configure(connection)
    with context.begin_transaction():
        context.run_migrations()


async def run_online() -> None:
    engine = create_async_engine(build_url(settings))
    async with engine.connect() as conn:
        await conn.run_sync(do_run)
    await engine.dispose()


if context.is_offline_mode():
    context.configure(url=build_url(settings).render_as_string(hide_password=True), target_metadata=target_metadata,
                      literal_binds=True, version_table_schema=SCHEMA)
    with context.begin_transaction():
        context.run_migrations()
else:
    asyncio.run(run_online())
