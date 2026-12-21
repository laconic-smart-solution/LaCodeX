"""Declarative base and shared column mixins."""

from __future__ import annotations

import hashlib
import uuid
from datetime import datetime

from sqlalchemy import DateTime, MetaData, func
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

from app.database.types import UUID

NAMING_CONVENTION = {
    "ix": "ix_%(column_0_label)s",
    "uq": "uq_%(table_name)s_%(column_0_N_name)s",
    "ck": "ck_%(table_name)s_%(constraint_name)s",
    "fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s",
    "pk": "pk_%(table_name)s",
}


class Base(DeclarativeBase):
    # No explicit schema: PostgreSQL uses search_path. Oracle uses the login user's schema.
    metadata = MetaData(naming_convention=NAMING_CONVENTION)


def fit_identifier_limit(metadata: MetaData, limit: int = 30) -> None:
    """Oracle 12.1 rejects identifiers longer than 30 characters."""
    seen: set[str] = set()

    def unique(name: str) -> str:
        if len(name) <= limit and name not in seen:
            seen.add(name)
            return name
        digest = hashlib.sha256(name.encode()).hexdigest()[:8]
        short = f"{name[: limit - 9].rstrip('_')}_{digest}"
        while short in seen:
            digest = hashlib.sha256(short.encode()).hexdigest()[:8]
            short = f"{name[: limit - 9].rstrip('_')}_{digest}"
        seen.add(short)
        return short

    for table in metadata.tables.values():
        for constraint in table.constraints:
            if constraint.name:
                constraint.name = unique(constraint.name)
        for index in table.indexes:
            if index.name:
                index.name = unique(index.name)


class UUIDPk:
    id: Mapped[uuid.UUID] = mapped_column(UUID, primary_key=True, default=uuid.uuid4)


class Timestamps:
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )
