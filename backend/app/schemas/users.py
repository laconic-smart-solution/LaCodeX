from __future__ import annotations

import uuid
from datetime import datetime
from decimal import Decimal

from pydantic import BaseModel, ConfigDict, EmailStr, Field, SecretStr

from app.models.enums import ClaudeEligibilityStatus, RoleName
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
    claude_access_eligible: str = ClaudeEligibilityStatus.PENDING.value
    claude_eligibility_note: str | None = None
    claude_key_hint: str | None = Field(
        default=None, description="Last four characters of the admin-set Claude key; null when unset"
    )
    lcn_key_prefix: str | None = Field(
        default=None, description="Prefix of the Laconic API key, e.g. lcn_ab12cd. The full key is never returned"
    )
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
    claude_access_eligible: ClaudeEligibilityStatus = ClaudeEligibilityStatus.PENDING
    claude_eligibility_note: str | None = Field(default=None, max_length=1000)


class UserUpdate(BaseModel):
    display_name: str | None = Field(default=None, min_length=1, max_length=200)
    email: EmailStr | None = None
    department_code: str | None = None
    is_active: bool | None = None
    roles: list[RoleName] | None = None
    monthly_budget_usd: Decimal | None = Field(default=None, ge=0)
    claude_access_eligible: ClaudeEligibilityStatus | None = None
    claude_eligibility_note: str | None = Field(default=None, max_length=1000)
    profile: dict | None = None


class ProfileUpdate(BaseModel):
    """Fields a user may change on their own profile."""

    display_name: str | None = Field(default=None, min_length=1, max_length=200)
    profile: dict | None = None


class DevTokenRequest(BaseModel):
    username: str = Field(max_length=100)
    password: SecretStr = Field(max_length=128)


class RegisterRequest(BaseModel):
    """Public developer self-registration payload. Role and Claude eligibility are server-assigned."""

    model_config = ConfigDict(extra="forbid")

    username: str = Field(min_length=2, max_length=100, pattern=r"^[a-z0-9][a-z0-9_.-]*$")
    email: EmailStr
    display_name: str = Field(min_length=1, max_length=200)
    employee_id: str | None = Field(default=None, min_length=1, max_length=64, pattern=r"^[A-Za-z0-9_.-]+$")
    password: SecretStr = Field(min_length=8, max_length=128)


class PasswordChange(BaseModel):
    current_password: SecretStr = Field(max_length=128)
    new_password: SecretStr = Field(min_length=8, max_length=128)


class PasswordReset(BaseModel):
    password: SecretStr = Field(min_length=7, max_length=128)


class AnthropicKeyIn(BaseModel):
    api_key: SecretStr = Field(max_length=300)


class AnthropicKeyOut(BaseModel):
    configured: bool
    hint: str | None = Field(default=None, description="Last four characters; the key itself is never returned")


class LcnKeyOut(BaseModel):
    """Returned only when an admin generates a key. Later responses include the prefix alone."""

    api_key: str = Field(description="Full Laconic API key. Shown once; only its hash is stored")
    prefix: str


class TokenOut(BaseModel):
    access_token: str
    token_type: str = "bearer"  # noqa: S105
    expires_at: int


class SsoSessionOut(BaseModel):
    """Authorize-server sign-in. A code is still required when otp_required is true."""

    otp_required: bool
    email: str | None = None
    access_token: str | None = None
    refresh_token: str | None = None
    token_type: str = "bearer"  # noqa: S105
    expires_at: int | None = None


class SsoRefreshRequest(BaseModel):
    refresh_token: str = Field(min_length=1, max_length=16384)


class SsoOtpRequest(BaseModel):
    email: EmailStr
    otp: str = Field(min_length=1, max_length=20)


class SsoResendRequest(BaseModel):
    email: EmailStr
