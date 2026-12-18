"""Replaceable authentication layer.

``AuthProvider`` implementations turn an incoming HTTP/WebSocket request into
an ``Identity`` (who the caller claims to be, as asserted by a trusted
mechanism). The application then maps the identity to a local ``User``.

Providers:

* ``DevTokenAuthProvider`` – HMAC-SHA256 signed, expiring bearer tokens for
  development. Refused in production by settings validation.
* ``TrustedHeaderAuthProvider`` – for the future Apache + company SSO setup:
  Apache authenticates the user (mod_auth_openidc / mod_auth_mellon / Kerberos)
  and forwards ``X-Remote-User``. Headers are only trusted from configured
  proxy IP addresses.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import time
from abc import ABC, abstractmethod
from dataclasses import dataclass

from starlette.requests import HTTPConnection

from app.core.config import Settings
from app.core.errors import AuthenticationError


@dataclass(frozen=True)
class Identity:
    subject: str  # local user id (dev), authorize-server user id (sso), or SSO username (trusted_header)
    provider: str
    email: str | None = None
    username: str | None = None
    is_local_user_id: bool = False


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def _unb64(data: str) -> bytes:
    return base64.urlsafe_b64decode(data + "=" * (-len(data) % 4))


def extract_bearer(conn: HTTPConnection) -> str | None:
    header = conn.headers.get("authorization")
    if header and header.lower().startswith("bearer "):
        return header[7:].strip()
    # WebSockets in browsers cannot set headers: accept a query parameter.
    if conn.scope.get("type") == "websocket":
        return conn.query_params.get("access_token")
    return None


class AuthProvider(ABC):
    name: str

    @abstractmethod
    async def authenticate(self, conn: HTTPConnection) -> Identity: ...


class DevTokenAuthProvider(AuthProvider):
    name = "dev"

    def __init__(self, secret: str, ttl_minutes: int) -> None:
        if len(secret) < 32:
            raise ValueError("AUTH_SECRET_KEY must be at least 32 characters")
        self._key = secret.encode()
        self.ttl = ttl_minutes * 60

    def issue(self, user_id: str, *, ttl_seconds: int | None = None) -> tuple[str, int]:
        exp = int(time.time()) + (ttl_seconds or self.ttl)
        payload = _b64(json.dumps({"sub": user_id, "exp": exp, "typ": "dev"}, separators=(",", ":")).encode())
        sig = _b64(hmac.new(self._key, payload.encode(), hashlib.sha256).digest())
        return f"{payload}.{sig}", exp

    def verify(self, token: str) -> Identity:
        try:
            payload, sig = token.split(".", 1)
            expected = _b64(hmac.new(self._key, payload.encode(), hashlib.sha256).digest())
            if not hmac.compare_digest(sig, expected):
                raise AuthenticationError("Invalid token")
            data = json.loads(_unb64(payload))
        except AuthenticationError:
            raise
        except Exception as exc:
            raise AuthenticationError("Malformed token") from exc
        if data.get("typ") != "dev" or int(data.get("exp", 0)) < time.time():
            raise AuthenticationError("Token expired")
        return Identity(subject=str(data["sub"]), provider=self.name, is_local_user_id=True)

    async def authenticate(self, conn: HTTPConnection) -> Identity:
        token = extract_bearer(conn)
        if not token:
            raise AuthenticationError("Missing bearer token")
        return self.verify(token)


class TrustedHeaderAuthProvider(AuthProvider):
    name = "trusted_header"

    def __init__(self, user_header: str, email_header: str, trusted_proxies: list[str]) -> None:
        self.user_header = user_header
        self.email_header = email_header
        self.trusted = set(trusted_proxies)

    async def authenticate(self, conn: HTTPConnection) -> Identity:
        peer = conn.client.host if conn.client else None
        if peer not in self.trusted:
            raise AuthenticationError("Request did not arrive through the trusted proxy")
        subject = conn.headers.get(self.user_header)
        if not subject:
            raise AuthenticationError("Missing SSO identity header")
        return Identity(subject=subject.strip(), provider=self.name, email=conn.headers.get(self.email_header))


class SsoJwtAuthProvider(AuthProvider):
    """Accepts an access token from the Laconic authorize server (lcn-sso).

    The token is an RS256 JWT. The public keys come from the server's JWKS,
    the same endpoint PMS uses. A refresh token is rejected.
    """

    name = "sso"

    def __init__(self, jwks_url: str, application_code: str) -> None:
        import jwt

        self._jwt = jwt
        self._jwks = jwt.PyJWKClient(jwks_url, cache_keys=True)
        self.application_code = application_code.strip()

    def _signing_key(self, token: str):
        header = self._jwt.get_unverified_header(token)
        kid = header.get("kid")
        if kid:
            return self._jwks.get_signing_key_from_jwt(token).key
        # The authorize server signs with RS256 and does not put a key id in the token.
        # Its JWKS document publishes that one key.
        keys = self._jwks.get_signing_keys()
        if len(keys) != 1:
            raise AuthenticationError("Invalid token")
        return keys[0].key

    def verify(self, token: str) -> Identity:
        try:
            key = self._signing_key(token)
            data = self._jwt.decode(
                token,
                key,
                algorithms=["RS256"],
                # The authorize server sends a numeric subject. PyJWT rejects that unless this is off.
                options={"verify_aud": False, "verify_iss": False, "verify_sub": False},
            )
        except Exception as exc:
            raise AuthenticationError("Invalid token") from exc
        if data.get("token_type") == "refresh":
            raise AuthenticationError("Invalid token")
        azp = data.get("azp")
        if self.application_code and azp and str(azp) != self.application_code:
            raise AuthenticationError("Invalid token")
        subject = next(
            (str(data[key]).strip() for key in ("userid", "userId", "user_id", "id", "sub") if data.get(key)),
            "",
        )
        if not subject:
            raise AuthenticationError("Invalid token")
        email = data.get("email")
        username = data.get("preferred_username") or data.get("username")
        return Identity(
            subject=subject,
            provider=self.name,
            email=str(email).strip() if email else None,
            username=str(username).strip() if username else None,
        )

    async def authenticate(self, conn: HTTPConnection) -> Identity:
        token = extract_bearer(conn)
        if not token:
            raise AuthenticationError("Missing bearer token")
        return self.verify(token)


def build_auth_provider(settings: Settings) -> AuthProvider:
    if settings.auth_mode == "dev":
        return DevTokenAuthProvider(settings.auth_secret_key.get_secret_value(), settings.dev_token_ttl_minutes)
    if settings.auth_mode == "sso":
        return SsoJwtAuthProvider(settings.sso_jwks_url, settings.sso_application_code)
    return TrustedHeaderAuthProvider(
        settings.trusted_header_user, settings.trusted_header_email, settings.trusted_proxy_ips
    )
