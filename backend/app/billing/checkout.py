"""Starts a Payni checkout for a signed-in workspace user and remembers it."""

from __future__ import annotations

import json
import uuid
from urllib.parse import urlsplit, urlunsplit

from app.billing.catalog import credit_charge, plan_charge, token_charge
from app.billing.payni import PayniClient
from app.core.errors import NotFoundError, ServiceUnavailableError, ValidationFailedError
from app.core.redis import Broker

_TTL = 7 * 24 * 60 * 60
_PAID = {"SUCCESS", "PAID", "COMPLETED", "COMPLETE"}


class CheckoutService:
    def __init__(self, broker: Broker, payni: PayniClient, currency: str) -> None:
        self.broker = broker
        self.payni = payni
        self.currency = currency.strip().upper() or "USD"

    async def start(
        self,
        *,
        user_id: uuid.UUID,
        username: str,
        kind: str,
        plan_id: str | None,
        model_id: str | None,
        tokens: int | None,
        amount: object | None = None,
        return_url: str | None,
        origin: str | None,
    ) -> dict:
        if not self.payni.configured:
            raise ServiceUnavailableError("Payni is not configured.")
        try:
            if kind == "plan":
                label, amount = plan_charge(plan_id or "")
            elif kind == "tokens":
                label, amount = token_charge(model_id or "", tokens or 0)
            elif kind == "credit":
                label, amount = credit_charge(amount if amount is not None else 0)
            else:
                raise ValueError("Choose a plan or a credit amount.")
        except ValueError as exc:
            raise ValidationFailedError(str(exc)) from exc
        reference = f"lcx-{uuid.uuid4().hex[:16]}"
        callback = _callback(return_url, origin, reference)
        redirect = await self.payni.create_checkout(
            amount=amount, currency=self.currency, reference=reference, callback=callback
        )
        record = {
            "reference": reference,
            "user_id": str(user_id),
            "username": username,
            "kind": kind,
            "label": label,
            "amount": f"{amount:.2f}",
            "currency": self.currency,
            "status": "PENDING",
            "redirect_url": redirect,
        }
        await self.broker.set(_key(reference), json.dumps(record), _TTL)
        return record

    async def status(self, reference: str, user_id: uuid.UUID) -> dict:
        record = await self._owned(reference, user_id)
        if record["status"] not in _PAID:
            remote = await self.payni.payment_status(reference)
            if remote and remote.upper() in _PAID:
                record["status"] = remote.upper()
                await self.broker.set(_key(reference), json.dumps(record), _TTL)
        return record

    async def apply_webhook(self, reference: str, reported_status: str) -> None:
        raw = await self.broker.get(_key(reference))
        if not raw:
            return
        record = json.loads(raw)
        remote = await self.payni.payment_status(reference)
        confirmed = (remote or "").upper()
        if confirmed in _PAID or (not remote and reported_status.upper() in _PAID and not self.payni.configured):
            record["status"] = confirmed or reported_status.upper()
            await self.broker.set(_key(reference), json.dumps(record), _TTL)

    async def _owned(self, reference: str, user_id: uuid.UUID) -> dict:
        raw = await self.broker.get(_key(reference))
        if not raw:
            raise NotFoundError("This checkout was not found.")
        record = json.loads(raw)
        if record.get("user_id") != str(user_id):
            raise NotFoundError("This checkout was not found.")
        return record


def _key(reference: str) -> str:
    return f"billing:checkout:{reference}"


def _callback(return_url: str | None, origin: str | None, reference: str) -> str | None:
    if not return_url or not origin:
        return None
    target = urlsplit(return_url)
    allowed = urlsplit(origin)
    if target.scheme not in {"http", "https"} or target.netloc != allowed.netloc or target.netloc == "":
        raise ValidationFailedError("The return address does not match this site.")
    return urlunsplit((target.scheme, target.netloc, target.path, f"checkout={reference}", ""))
