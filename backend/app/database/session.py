"""Async SQLAlchemy engine/session management for PostgreSQL or Oracle."""

from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from sqlalchemy import URL, event
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker, create_async_engine

from app.core.config import Settings, get_settings


def build_url(settings: Settings, driver: str | None = None) -> URL:
    # URL.create avoids having to percent-encode passwords containing '@' etc.
    if settings.db_type == "oracle":
        return URL.create(
            driver or "oracle+oracledb",
            username=settings.db_user,
            password=settings.db_password.get_secret_value(),
            host=settings.db_host,
            port=settings.db_port,
            query={"service_name": settings.db_name},
        )
    return URL.create(
        driver or "postgresql+asyncpg",
        username=settings.db_user,
        password=settings.db_password.get_secret_value(),
        host=settings.db_host,
        port=settings.db_port,
        database=settings.db_name,
    )


def create_engine(settings: Settings) -> AsyncEngine:
    connect_args: dict = {}
    if settings.db_type == "postgres":
        # All application tables live in a dedicated schema of the existing database.
        connect_args = {"server_settings": {"search_path": settings.db_schema, "application_name": "laconic-api"}}
    engine = create_async_engine(
        build_url(settings),
        echo=settings.db_echo,
        pool_size=settings.db_pool_size,
        max_overflow=settings.db_max_overflow,
        pool_pre_ping=True,
        connect_args=connect_args,
    )
    if settings.db_type == "oracle":
        schema = settings.db_user.upper()

        @event.listens_for(engine.sync_engine, "connect")
        def _set_schema(dbapi_connection, _record) -> None:  # noqa: ANN001
            cursor = dbapi_connection.cursor()
            cursor.execute(f'ALTER SESSION SET CURRENT_SCHEMA = "{schema}"')
            cursor.close()

    return engine


class Database:
    def __init__(self, settings: Settings | None = None) -> None:
        self.settings = settings or get_settings()
        self.engine = create_engine(self.settings)
        self.sessionmaker = async_sessionmaker(self.engine, expire_on_commit=False, class_=AsyncSession)

    @asynccontextmanager
    async def session(self) -> AsyncIterator[AsyncSession]:
        async with self.sessionmaker() as session:
            try:
                yield session
                await session.commit()
            except BaseException:
                await session.rollback()
                raise

    async def dispose(self) -> None:
        await self.engine.dispose()
