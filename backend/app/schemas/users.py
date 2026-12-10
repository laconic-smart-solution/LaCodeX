from __future__ import annotations

import uuid
from datetime import datetime
from decimal import Decimal

from pydantic import BaseModel, EmailStr, Field

from app.models.enums import RoleName
from app.schemas.common import ORMModel


class DepartmentOut(ORMModel):
    id: uuid.UUID
    code: str
    name: str


class DepartmentCreate(BaseModel):
    code: str = Field(min_length=1, max_length=50, pattern=r"^[A-Za-z0-9_-]+$")
    name: str = Field(min_length=1, max_length=200)
    description: str | None = None


class UserOut(ORMModel):
    id: uuid.UUID
    employee_id: str
    username: str
    email: str
    display_name: str
    department: DepartmentOut | None
    is_active: bool
    role_names: list[str] = Field(serialization_alias="roles")
    monthly_budget_usd: Decimal | None
    last_login_at: datetime | None
    created_at: datetime
    updated_at: datetime


class MeOut(UserOut):
    permissions: list[str]


class UserCreate(BaseModel):
    employee_id: str = Field(min_length=1, max_length=64, pattern=r"^[A-Za-z0-9_.-]+$")
    username: str = Field(min_length=2, max_length=100, pattern=r"^[a-z0-9][a-z0-9_.-]*$")
    email: EmailStr
    display_name: str = Field(min_length=1, max_length=200)
    department_code: str | None = None
    roles: list[RoleName] = Field(default_factory=lambda: [RoleName.DEVELOPER])
    monthly_budget_usd: Decimal | None = Field(default=None, ge=0)
    external_subject: str | None = Field(default=None, max_length=255)


class UserUpdate(BaseModel):
    display_name: str | None = Field(default=None, min_length=1, max_length=200)
    email: EmailStr | None = None
    department_code: str | None = None
    is_active: bool | None = None
    roles: list[RoleName] | None = None
    monthly_budget_usd: Decimal | None = Field(default=None, ge=0)
    profile: dict | None = None


class ProfileUpdate(BaseModel):
    """Fields a user may change on their own profile."""

    display_name: str | None = Field(default=None, min_length=1, max_length=200)
    profile: dict | None = None


class DevTokenRequest(BaseModel):
    username: str


class TokenOut(BaseModel):
    access_token: str
    token_type: str = "bearer"  # noqa: S105
    expires_at: int
