"""Editable text and prices of the public pricing page."""

from __future__ import annotations

import uuid

from sqlalchemy import ForeignKey, String
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base, Timestamps
from app.database.types import UUID, JSONDoc


class PricingSection(Timestamps, Base):
    """One row per part of the page: ``page``, ``plans``, ``enterprise`` and ``credit``."""

    __tablename__ = "pricing_sections"

    section: Mapped[str] = mapped_column(String(20), primary_key=True)
    content: Mapped[dict] = mapped_column(JSONDoc, nullable=False)
    updated_by: Mapped[uuid.UUID | None] = mapped_column(UUID, ForeignKey("users.id"), nullable=True)
