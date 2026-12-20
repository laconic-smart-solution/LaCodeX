"""Calls the Laconic authorize server (lcn-sso) from the API.

The browser never talks to that server directly. Sign-in, registration, and the
one-time code all go through these methods.
"""

from __future__ import annotations

from dataclasses import dataclass

import httpx

from app.core.errors import AuthenticationError, ConflictError, ServiceUnavailableError, ValidationFailedError


@dataclass(frozen=True)
class AuthorizeAccount:
    user_id: str
    email: str
    otp_verified: bool
    access_token: str | None
    expires_in: int | None
    refresh_token: str | None = None


@dataclass(frozen=True)
class AuthorizeTokens:
    access_token: str
    refresh_token: str | None
    expires_in: int | None


class AuthorizeServerClient:
    def __init__(
        self,
        base_url: str,
        application_code: str,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.application_code = application_code.strip()
        self._transport = transport

    async def login(self, username: str, password: str) -> AuthorizeAccount:
        response = await self._send(
            "POST",
            "lcn-sso/auth/login",
            json={"username": username, "password": password},
            headers={"X-Application-Code": self.application_code},
        )
        return self._account(response, fallback_email="")

    async def sign_up(
        self,
        *,
        username: str,
        email: str,
        password: str,
        first_name: str,
        last_name: str,
    ) -> AuthorizeAccount:
        response = await self._send(
            "POST",
            "lcn-sso/auth/sign-up",
            params={"applicationCode": self.application_code},
            json={
                "username": username,
                "email": email,
                "password": password,
                "firstName": first_name,
                "lastName": last_name,
                "profileImage": None,
            },
        )
        return self._account(response, fallback_email=email)

    async def verify_otp(self, email: str, otp: str) -> AuthorizeAccount:
        response = await self._send(
            "POST",
            "lcn-sso/auth/verify/otp",
            params={"email": email, "otp": otp, "applicationCode": self.application_code},
        )
        return self._account(response, fallback_email=email)

    async def refresh(self, refresh_token: str) -> AuthorizeTokens:
        response = await self._send(
            "POST",
            "lcn-sso/auth/refresh",
            params={"refreshToken": refresh_token},
            headers={"X-Application-Code": self.application_code},
        )
        tokens = self._tokens(response)
        if not tokens.access_token:
            raise AuthenticationError("The authorize server did not return an access token.")
        return tokens

    async def resend_otp(self, email: str) -> str:
        response = await self._send("POST", "lcn-sso/auth/resend-otp/email", params={"email": email})
        body = _json_body(response)
        message = body.get("message")
        return str(message).strip() if message else "A new verification code was sent."

    async def _send(self, method: str, path: str, **kwargs: object) -> httpx.Response:
        url = f"{self.base_url}/{path.lstrip('/')}"
        headers = {"Accept": "*/*"}
        extra = kwargs.pop("headers", None)
        if isinstance(extra, dict):
            headers.update(extra)
        try:
            async with httpx.AsyncClient(timeout=20, transport=self._transport) as client:
                response = await client.request(method, url, headers=headers, **kwargs)  # type: ignore[arg-type]
        except httpx.HTTPError as exc:
            raise ServiceUnavailableError("The authorize server is unavailable. Try again.") from exc
        _raise_for_status(response)
        return response

    def _account(self, response: httpx.Response, *, fallback_email: str) -> AuthorizeAccount:
        data = _json_body(response).get("data")
        if not isinstance(data, dict):
            raise ServiceUnavailableError("The authorize server returned an unexpected response.")
        user_id = data.get("userId")
        if user_id is None or str(user_id).strip() == "":
            raise ServiceUnavailableError("The authorize server did not return an account id.")
        email = str(data.get("email") or fallback_email).strip()
        tokens = self._token_fields(data)
        return AuthorizeAccount(
            user_id=str(user_id).strip(),
            email=email,
            otp_verified=bool(data.get("otpVerified")),
            access_token=tokens.access_token or None,
            expires_in=tokens.expires_in,
            refresh_token=tokens.refresh_token,
        )

    def _tokens(self, response: httpx.Response) -> AuthorizeTokens:
        body = _json_body(response)
        data = body.get("data") if isinstance(body.get("data"), dict) else body
        if not isinstance(data, dict):
            raise ServiceUnavailableError("The authorize server returned an unexpected response.")
        return self._token_fields(data)

    def _token_fields(self, data: dict) -> AuthorizeTokens:
        token = data.get("token") if isinstance(data.get("token"), dict) else data
        access_token = str(token.get("access_token")).strip() if token.get("access_token") else ""
        refresh_token = str(token.get("refresh_token")).strip() if token.get("refresh_token") else ""
        expires_in = token.get("expires_in")
        try:
            expires = int(expires_in) if expires_in else None
        except (TypeError, ValueError):
            expires = None
        return AuthorizeTokens(
            access_token=access_token,
            refresh_token=refresh_token or None,
            expires_in=expires if expires and expires > 0 else None,
        )


def _json_body(response: httpx.Response) -> dict:
    try:
        body = response.json()
    except ValueError as exc:
        raise ServiceUnavailableError("The authorize server returned an unexpected response.") from exc
    return body if isinstance(body, dict) else {}


def _raise_for_status(response: httpx.Response) -> None:
    if response.is_success:
        return
    message = _message(response)
    if response.status_code == 409:
        raise ConflictError(message or "An account with these details already exists.")
    if response.status_code == 422:
        raise ValidationFailedError(message or "The authorize server rejected these details.")
    if 400 <= response.status_code < 500:
        raise AuthenticationError(message or "The authorize server refused the request.")
    raise ServiceUnavailableError("The authorize server is unavailable. Try again.")


def _message(response: httpx.Response) -> str:
    try:
        body = response.json()
    except ValueError:
        return ""
    if isinstance(body, dict) and body.get("message"):
        return str(body["message"]).strip()
    return ""
