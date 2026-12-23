"""Recorded product releases."""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import DateTime, String
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base, UUIDPk


class AppRelease(UUIDPk, Base):
    __tablename__ = "app_releases"

    version: Mapped[str] = mapped_column(String(8), unique=True)
    timezone: Mapped[str] = mapped_column(String(64))
    released_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    developer_name: Mapped[str] = mapped_column(String(200))
    git_sha: Mapped[str | None] = mapped_column(String(64))
