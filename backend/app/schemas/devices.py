from __future__ import annotations

import uuid
from datetime import datetime

from pydantic import BaseModel, Field

from app.schemas.common import ORMModel


class DeviceRegisterIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    platform: str = Field(min_length=1, max_length=40)
    fingerprint: str = Field(min_length=8, max_length=128)
    app_version: str | None = Field(default=None, max_length=64)


class DeviceOut(ORMModel):
    id: uuid.UUID
    user_id: uuid.UUID
    name: str
    platform: str
    fingerprint: str
    app_version: str | None
    last_seen_at: datetime | None
    revoked_at: datetime | None
    created_at: datetime
    updated_at: datetime


class DeviceTokenRequest(BaseModel):
    device_id: uuid.UUID | None = None


class DeviceTokenOut(BaseModel):
    token: str
    token_type: str = "bearer"  # noqa: S105
    token_prefix: str
    device_id: uuid.UUID
    session_id: uuid.UUID
    expires_at: datetime
    llm_base_url: str
