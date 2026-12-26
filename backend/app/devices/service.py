"""Device registration, revocation, eligibility checks, and short-lived hashed device tokens."""

from __future__ import annotations

import hashlib
import secrets
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.audit.service import RequestContext, record_audit
from app.core.config import Settings
from app.core.errors import AuthenticationError, ConflictError, NotFoundError, PermissionDeniedError
from app.models import CodingSession, Device, DeviceToken, User
from app.models.enums import ClaudeEligibilityStatus, Permission, SessionLocation, SessionStatus
from app.schemas.devices import DeviceRegisterIn

TOKEN_PREFIX = "lac_dev_"  # noqa: S105
CLAUDE_NOT_ENABLED_MESSAGE = "Claude access is not enabled for this account/region"


def hash_device_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def generate_device_token() -> tuple[str, str, str]:
    """Return (raw_token, sha256_hash, display_prefix). Raw token is never stored."""
    raw = f"{TOKEN_PREFIX}{secrets.token_urlsafe(36)}"
    return raw, hash_device_token(raw), raw[:14]


@dataclass(frozen=True)
class VerifiedDeviceContext:
    user: User
    device: Device
    token: DeviceToken
    session: CodingSession | None


class DeviceService:
    def __init__(self, db: AsyncSession, settings: Settings) -> None:
        self.db = db
        self.settings = settings

    @staticmethod
    def ensure_local_access_allowed(user: User) -> None:
        """Enforce active status, role permission, and explicit compliance eligibility.

        Never reveals internal risk signals to ordinary users when eligibility is not approved.
        """
        if not user.is_active:
            raise AuthenticationError("User account is deactivated")
        if Permission.LOCAL_SESSIONS.value not in user.permissions:
            raise PermissionDeniedError(
                "Local coding sessions are not enabled for your role",
                code="LOCAL_SESSIONS_DISABLED",
            )
        if user.claude_access_eligible != ClaudeEligibilityStatus.APPROVED.value:
            raise PermissionDeniedError(
                CLAUDE_NOT_ENABLED_MESSAGE,
                code="CLAUDE_ACCESS_NOT_ENABLED",
            )

    async def get_owned(self, device_id: uuid.UUID, user_id: uuid.UUID) -> Device:
        device = await self.db.get(Device, device_id)
        if not device or device.user_id != user_id:
            raise NotFoundError("Device not found")
        return device

    async def get_active_owned(self, device_id: uuid.UUID, user_id: uuid.UUID) -> Device:
        device = await self.get_owned(device_id, user_id)
        if device.revoked_at is not None:
            raise PermissionDeniedError("Device has been revoked", code="DEVICE_REVOKED")
        return device

    async def register(
        self, user: User, body: DeviceRegisterIn, ctx: RequestContext | None = None
    ) -> Device:
        now = datetime.now(UTC)
        existing = await self.db.scalar(
            select(Device).where(Device.user_id == user.id, Device.fingerprint == body.fingerprint)
        )
        if existing:
            existing.name = body.name
            existing.platform = body.platform
            existing.app_version = body.app_version
            existing.last_seen_at = now
            # Re-registering an explicitly revoked device is allowed only by creating a clean reactivation
            # if the user explicitly signs in again on the same machine: keep revoked_at cleared on fresh register.
            if existing.revoked_at is not None:
                existing.revoked_at = None
            await self.db.flush()
            await self.db.refresh(existing)
            await record_audit(
                self.db,
                "device.register",
                actor_id=user.id,
                resource_type="device",
                resource_id=existing.id,
                details={"platform": existing.platform, "reused": True},
                context=ctx,
            )
            return existing

        device = Device(
            user_id=user.id,
            name=body.name,
            platform=body.platform,
            fingerprint=body.fingerprint,
            app_version=body.app_version,
            last_seen_at=now,
        )
        self.db.add(device)
        await self.db.flush()
        await self.db.refresh(device)
        await record_audit(
            self.db,
            "device.register",
            actor_id=user.id,
            resource_type="device",
            resource_id=device.id,
            details={"platform": device.platform, "reused": False},
            context=ctx,
        )
        return device

    async def list_for_user(self, user_id: uuid.UUID) -> list[Device]:
        rows = (
            await self.db.scalars(
                select(Device).where(Device.user_id == user_id).order_by(Device.created_at.desc())
            )
        ).all()
        return list(rows)

    async def revoke(self, user: User, device_id: uuid.UUID, ctx: RequestContext | None = None) -> Device:
        device = await self.get_owned(device_id, user.id)
        now = datetime.now(UTC)
        if device.revoked_at is None:
            device.revoked_at = now
        await self.db.execute(
            update(DeviceToken)
            .where(DeviceToken.device_id == device.id, DeviceToken.revoked_at.is_(None))
            .values(revoked_at=now)
        )
        await record_audit(
            self.db,
            "device.revoke",
            actor_id=user.id,
            resource_type="device",
            resource_id=device.id,
            details={"name": device.name, "platform": device.platform},
            context=ctx,
        )
        await self.db.flush()
        await self.db.refresh(device)
        return device

    async def revoke_all_for_user(self, user_id: uuid.UUID) -> int:
        now = datetime.now(UTC)
        res = await self.db.execute(
            update(DeviceToken)
            .where(DeviceToken.user_id == user_id, DeviceToken.revoked_at.is_(None))
            .values(revoked_at=now)
        )
        return int(res.rowcount or 0)

    async def revoke_for_session(self, session_id: uuid.UUID) -> int:
        now = datetime.now(UTC)
        res = await self.db.execute(
            update(DeviceToken)
            .where(DeviceToken.session_id == session_id, DeviceToken.revoked_at.is_(None))
            .values(revoked_at=now)
        )
        return int(res.rowcount or 0)

    async def issue_session_token(
        self,
        user: User,
        session: CodingSession,
        device_id: uuid.UUID | None = None,
        ctx: RequestContext | None = None,
    ) -> tuple[str, DeviceToken]:
        self.ensure_local_access_allowed(user)
        if session.location != SessionLocation.LOCAL.value:
            raise ConflictError("Device tokens can only be issued for local sessions")
        if session.status == SessionStatus.STOPPED.value:
            raise ConflictError("Session is stopped; resume it first", code="SESSION_STOPPED")
        target_device_id = device_id or session.device_id
        if not target_device_id:
            raise ConflictError("Local session has no associated device")
        device = await self.get_active_owned(target_device_id, user.id)
        if session.device_id and session.device_id != device.id:
            raise PermissionDeniedError("Device does not match session")

        now = datetime.now(UTC)
        device.last_seen_at = now
        raw, token_hash, prefix = generate_device_token()
        expires_at = now + timedelta(hours=self.settings.device_token_ttl_hours)

        token_row = DeviceToken(
            device_id=device.id,
            user_id=user.id,
            session_id=session.id,
            token_hash=token_hash,
            token_prefix=prefix,
            expires_at=expires_at,
        )
        self.db.add(token_row)
        await self.db.flush()
        await record_audit(
            self.db,
            "device.token_issue",
            actor_id=user.id,
            resource_type="session",
            resource_id=session.id,
            details={"device_id": str(device.id), "token_prefix": prefix, "expires_at": expires_at.isoformat()},
            context=ctx,
        )
        return raw, token_row

    async def verify_token(self, raw_token: str) -> VerifiedDeviceContext:
        if not raw_token or not raw_token.startswith(TOKEN_PREFIX):
            raise AuthenticationError("Invalid device token")
        token_hash = hash_device_token(raw_token)
        token_row = await self.db.scalar(select(DeviceToken).where(DeviceToken.token_hash == token_hash))
        if not token_row:
            raise AuthenticationError("Invalid device token")
        now = datetime.now(UTC)
        if token_row.revoked_at is not None:
            raise AuthenticationError("Device token has been revoked")
        if token_row.expires_at <= now:
            raise AuthenticationError("Device token has expired")

        device = await self.db.get(Device, token_row.device_id)
        if not device or device.user_id != token_row.user_id or device.revoked_at is not None:
            raise AuthenticationError("Device is revoked or unavailable")

        user = await self.db.get(User, token_row.user_id)
        if not user:
            raise AuthenticationError("User not found")
        await self.db.refresh(user, attribute_names=["roles"])
        self.ensure_local_access_allowed(user)

        session: CodingSession | None = None
        if token_row.session_id is not None:
            session = await self.db.get(CodingSession, token_row.session_id)
            if not session or session.user_id != user.id or session.deleted_at is not None:
                raise AuthenticationError("Session not found for token")
            if session.location != SessionLocation.LOCAL.value:
                raise PermissionDeniedError("Token is not bound to a local session")
            if session.status == SessionStatus.STOPPED.value:
                raise PermissionDeniedError("Session is stopped", code="SESSION_STOPPED")

        token_row.last_used_at = now
        device.last_seen_at = now
        await self.db.flush()
        return VerifiedDeviceContext(user=user, device=device, token=token_row, session=session)
