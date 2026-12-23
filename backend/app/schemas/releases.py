from __future__ import annotations

import uuid
from datetime import datetime

from pydantic import BaseModel, Field

from app.schemas.common import ORMModel


class ReleaseOut(ORMModel):
    id: uuid.UUID
    version: str
    timezone: str
    released_at: datetime
    developer_name: str
    git_sha: str | None = None


class ReleaseCreate(BaseModel):
    timezone: str | None = Field(default=None, max_length=64)
    developer_name: str | None = Field(default=None, max_length=200)
    git_sha: str | None = Field(default=None, max_length=64)
