"""ModelGateway abstraction and the LiteLLM proxy implementation.

Each developer supplies their own Anthropic key (see ``user_keys.py``). Only the
LiteLLM process uses it; there is no shared provider key.
Each developer gets a LiteLLM virtual key (budget + rate limits + spend
attribution). Claude Code is pointed at the gateway with that key via
``ANTHROPIC_BASE_URL`` / ``ANTHROPIC_AUTH_TOKEN``. There is deliberately no
fallback to calling Anthropic directly.
"""

from __future__ import annotations

import logging
import uuid
from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import Any

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings
from app.core.errors import ServiceUnavailableError
from app.litellm.user_keys import MISSING_KEY_MESSAGE, read_user_key
from app.models import ApiIdentity, User
from app.models.enums import IdentityKind
from app.security.secrets import SecretStore

log = logging.getLogger(__name__)


@dataclass
class GatewayCredential:
    base_url: str
    token: str
    identity_id: uuid.UUID | None


class ModelGateway(ABC):
    name: str

    @abstractmethod
    async def health(self) -> dict[str, Any]: ...

    @abstractmethod
    async def credential_for(self, db: AsyncSession, user: User) -> GatewayCredential:
        """Return (creating if needed) the per-user credential used by the agent runtime."""

    @abstractmethod
    async def revoke_user(self, db: AsyncSession, user: User) -> None: ...

    def agent_env(self, credential: GatewayCredential) -> dict[str, str]:
        return {
            "ANTHROPIC_BASE_URL": credential.base_url,
            "ANTHROPIC_AUTH_TOKEN": credential.token,
        }


class LiteLLMGateway(ModelGateway):
    name = "litellm"

    def __init__(self, settings: Settings, secrets: SecretStore, transport: httpx.AsyncBaseTransport | None = None):
        self.settings = settings
        self.secrets = secrets
        self._client = httpx.AsyncClient(
            base_url=settings.litellm_base_url.rstrip("/"),
            timeout=settings.litellm_timeout_seconds,
            transport=transport,
        )

    def _master_headers(self) -> dict[str, str]:
        if not self.settings.litellm_master_key:
            raise ServiceUnavailableError("LiteLLM master key is not configured", code="GATEWAY_NOT_CONFIGURED")
        return {"Authorization": f"Bearer {self.settings.litellm_master_key.get_secret_value()}"}

    async def health(self) -> dict[str, Any]:
        try:
            r = await self._client.get("/health/liveliness")
            return {"reachable": r.status_code == 200, "status_code": r.status_code}
        except httpx.HTTPError as exc:
            return {"reachable": False, "error": type(exc).__name__}

    async def _admin(self, method: str, path: str, **kwargs: Any) -> dict[str, Any]:
        try:
            r = await self._client.request(method, path, headers=self._master_headers(), **kwargs)
        except httpx.HTTPError as exc:
            raise ServiceUnavailableError("AI gateway is unavailable", code="GATEWAY_UNAVAILABLE") from exc
        if r.status_code >= 400:
            log.warning("litellm admin call failed", extra={"path": path, "status": r.status_code})
            raise ServiceUnavailableError(f"AI gateway rejected the request ({r.status_code})", code="GATEWAY_ERROR")
        return r.json() if r.content else {}

    async def ensure_user(self, user: User) -> None:
        budget = float(user.monthly_budget_usd) if user.monthly_budget_usd is not None else self.settings.litellm_default_user_budget_usd
        payload = {"user_id": str(user.id), "user_email": user.email, "max_budget": budget,
                   "budget_duration": self.settings.litellm_budget_duration}
        try:
            await self._admin("POST", "/user/new", json=payload)
        except ServiceUnavailableError:
            # Already exists -> update budget instead.
            await self._admin("POST", "/user/update", json=payload)

    async def credential_for(self, db: AsyncSession, user: User) -> GatewayCredential:
        if read_user_key(self.secrets, user.id) is None:  # fail now, not halfway into a turn
            raise ServiceUnavailableError(MISSING_KEY_MESSAGE, code="ANTHROPIC_KEY_MISSING")
        identity = await db.scalar(
            select(ApiIdentity).where(
                ApiIdentity.user_id == user.id,
                ApiIdentity.kind == IdentityKind.LITELLM_VIRTUAL_KEY,
                ApiIdentity.status == "ACTIVE",
            )
        )
        if identity and identity.secret_ref:
            try:
                return GatewayCredential(self.settings.litellm_base_url, self.secrets.get(identity.secret_ref), identity.id)
            except ServiceUnavailableError:
                # The key's encrypted file is not on this server (another machine created it, or
                # var\secrets was lost) or cannot be decrypted with this SECRETS_ENCRYPTION_KEY.
                # The raw key is unrecoverable: retire it and issue a new one.
                await self._retire_unreadable(db, identity)

        await self.ensure_user(user)
        alias = f"laconic-{user.username}-{uuid.uuid4().hex[:8]}"
        budget = float(user.monthly_budget_usd) if user.monthly_budget_usd is not None else self.settings.litellm_default_user_budget_usd
        data = await self._admin("POST", "/key/generate", json={
            "user_id": str(user.id),
            "key_alias": alias,
            "max_budget": budget,
            "budget_duration": self.settings.litellm_budget_duration,
            "rpm_limit": self.settings.litellm_rpm_limit,
            "tpm_limit": self.settings.litellm_tpm_limit,
            "models": self.settings.claude_allowed_models + [self.settings.claude_small_fast_model],
            "metadata": {"laconic_user_id": str(user.id), "employee_id": user.employee_id},
        })
        raw_key = data.get("key")
        if not raw_key:
            raise ServiceUnavailableError("AI gateway did not return a key", code="GATEWAY_ERROR")
        ref = self.secrets.put("litellm", f"user-{user.id}", raw_key)
        identity = ApiIdentity(
            user_id=user.id,
            kind=IdentityKind.LITELLM_VIRTUAL_KEY,
            provider="litellm",
            # LiteLLM's hashed token id: safe to store, lets admins correlate spend logs.
            external_id=str(data.get("token") or data.get("token_id") or alias),
            key_alias=alias,
            secret_ref=ref,
            metadata_={"max_budget": budget, "rpm_limit": self.settings.litellm_rpm_limit},
        )
        db.add(identity)
        await db.flush()
        return GatewayCredential(self.settings.litellm_base_url, raw_key, identity.id)

    async def _retire_unreadable(self, db: AsyncSession, identity: ApiIdentity) -> None:
        log.warning("litellm virtual key secret unreadable on this server; issuing a new key",
                    extra={"identity_id": str(identity.id), "key_alias": identity.key_alias})
        if identity.key_alias:
            try:  # best effort: block the old key in LiteLLM too
                await self._admin("POST", "/key/delete", json={"key_aliases": [identity.key_alias]})
            except ServiceUnavailableError:
                log.warning("could not delete the old litellm key", extra={"key_alias": identity.key_alias})
        identity.status = "REVOKED"
        identity.secret_ref = None
        await db.flush()  # before the new ACTIVE identity is inserted

    async def revoke_user(self, db: AsyncSession, user: User) -> None:
        identities = (await db.scalars(select(ApiIdentity).where(
            ApiIdentity.user_id == user.id, ApiIdentity.kind == IdentityKind.LITELLM_VIRTUAL_KEY,
            ApiIdentity.status == "ACTIVE"))).all()
        for identity in identities:
            if identity.secret_ref:
                try:
                    await self._admin("POST", "/key/delete", json={"keys": [self.secrets.get(identity.secret_ref)]})
                finally:
                    self.secrets.delete(identity.secret_ref)
            identity.status = "REVOKED"
            identity.secret_ref = None

    async def spend_for_user(self, user_id: uuid.UUID) -> dict[str, Any]:
        return await self._admin("GET", "/user/info", params={"user_id": str(user_id)})

    async def close(self) -> None:
        await self._client.aclose()


class StaticGateway(ModelGateway):
    """Test/offline gateway: returns a fixed credential and never calls out."""

    name = "static"

    def __init__(self, base_url: str = "http://gateway.invalid", token: str = "test-token") -> None:  # noqa: S107 - test double
        self.base_url, self.token = base_url, token

    async def health(self) -> dict[str, Any]:
        return {"reachable": True, "static": True}

    async def credential_for(self, db: AsyncSession, user: User) -> GatewayCredential:
        return GatewayCredential(self.base_url, self.token, None)

    async def revoke_user(self, db: AsyncSession, user: User) -> None:
        return None
