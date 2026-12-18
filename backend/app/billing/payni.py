"""Hosted Payni checkout. Same call the property system uses."""

from __future__ import annotations

from decimal import Decimal

import httpx

from app.core.errors import ServiceUnavailableError


class PayniClient:
    def __init__(self, base_url: str, app_id: str, app_secret: str, *, transport: httpx.AsyncBaseTransport | None = None) -> None:
        self.base_url = _normalize_base(base_url)
        self.app_id = app_id.strip()
        self.app_secret = app_secret.strip()
        self._transport = transport

    @property
    def configured(self) -> bool:
        return bool(self.base_url and self.app_id and self.app_secret)

    async def create_checkout(self, *, amount: Decimal, currency: str, reference: str, callback: str | None) -> str:
        body: dict[str, object] = {
            "id": self.app_id,
            "apiSecret": self.app_secret,
            "amount": float(amount),
            "currencyCode": currency,
            "referenceNo": reference,
        }
        if callback:
            body["callback"] = callback
        data = await self._post("/external/generate-redirect-url", body)
        url = str(data.get("url") or "").strip()
        if not url:
            raise ServiceUnavailableError("Payni did not return a checkout link.")
        return url

    async def payment_status(self, reference: str) -> str | None:
        try:
            data = await self._post(
                "/external/payment/status",
                {"id": self.app_id, "apiSecret": self.app_secret, "transId": reference},
            )
        except ServiceUnavailableError:
            return None
        status = data.get("status")
        return str(status).strip() if status else None

    async def _post(self, path: str, body: dict[str, object]) -> dict:
        if not self.configured:
            raise ServiceUnavailableError("Payni is not configured.")
        try:
            async with httpx.AsyncClient(transport=self._transport, timeout=20) as client:
                response = await client.post(self.base_url + path, json=body)
        except httpx.HTTPError as exc:
            raise ServiceUnavailableError("Payni is unavailable. Try again.") from exc
        if response.status_code >= 400:
            raise ServiceUnavailableError("Payni could not start this payment.")
        payload = response.json()
        data = payload.get("data") if isinstance(payload, dict) else None
        if isinstance(data, dict):
            return data
        if isinstance(payload, dict) and (payload.get("url") or payload.get("status")):
            return payload
        raise ServiceUnavailableError("Payni returned an unexpected reply.")


def _normalize_base(raw: str) -> str:
    base = raw.strip().rstrip("/")
    if not base:
        return ""
    if base.endswith("/api/v1"):
        return base
    if base.endswith("/api"):
        return base + "/v1"
    return base + "/api/v1"
