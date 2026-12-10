from __future__ import annotations

import uuid
from datetime import datetime
from decimal import Decimal

from pydantic import BaseModel, Field

from app.schemas.common import ORMModel


class WorkspaceOut(ORMModel):
    id: uuid.UUID
    owner_id: uuid.UUID
    slug: str
    status: str
    storage_quota_mb: int
    storage_used_bytes: int
    cpu_limit: Decimal
    memory_limit_mb: int
    runtime_provider: str
    last_started_at: datetime | None
    last_stopped_at: datetime | None
    last_backup_at: datetime | None
    created_at: datetime


class WorkspaceStatusOut(BaseModel):
    workspace_id: uuid.UUID
    status: str
    storage_used_bytes: int
    storage_quota_bytes: int
    active_sessions: int
    runtime_provider: str
    isolation_level: str


class WorkspaceLimitsUpdate(BaseModel):
    storage_quota_mb: int | None = Field(default=None, gt=0, le=1024 * 1024)
    cpu_limit: Decimal | None = Field(default=None, gt=0, le=64)
    memory_limit_mb: int | None = Field(default=None, ge=256, le=1024 * 256)


class BackupOut(BaseModel):
    workspace_id: uuid.UUID
    file_name: str
    size_bytes: int
    created_at: datetime


class ProjectCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    slug: str | None = Field(default=None, min_length=1, max_length=100, pattern=r"^[a-z0-9][a-z0-9-]*$")
    description: str | None = Field(default=None, max_length=5000)
    instructions: str | None = Field(default=None, max_length=50_000)


class ProjectUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=5000)
    instructions: str | None = Field(default=None, max_length=50_000)
    settings: dict | None = None


class RepositoryOut(ORMModel):
    id: uuid.UUID
    provider: str
    owner: str
    name: str
    full_name: str
    clone_url: str
    default_branch: str | None
    cloned_at: datetime | None


class ProjectOut(ORMModel):
    id: uuid.UUID
    workspace_id: uuid.UUID
    owner_id: uuid.UUID
    name: str
    slug: str
    description: str | None
    instructions: str | None
    settings: dict
    created_at: datetime
    updated_at: datetime
    repository: RepositoryOut | None = None
