"""Credits: received top-ups minus usage since the first one, independent of monthly limits."""

import uuid
from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import ROUND_FLOOR, Decimal

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.audit.service import RequestContext, record_audit
from app.billing.catalog import credit_charge
from app.billing.currency import normalize_currency
from app.billing.pricing import load_pricing
from app.core.errors import ConflictError, InsufficientCreditError, NotFoundError, ValidationFailedError
from app.models import BillingPayment, UsageRecord, User


@dataclass(frozen=True)
class CreditStatus:
    balance: Decimal
    # Only accounts that have topped up are limited by credit. Everyone else
    # stays on the monthly budget alone.
    exhausted: bool


async def pricing_currency(db: AsyncSession) -> str:
    pricing = await load_pricing(db)
    return normalize_currency(pricing.page.currency)


async def credit_status(db: AsyncSession, user_id: uuid.UUID) -> CreditStatus:
    currency = await pricing_currency(db)
    total, first = (await db.execute(
        select(func.sum(BillingPayment.amount), func.min(BillingPayment.received_at)).where(
            BillingPayment.user_id == user_id,
            BillingPayment.kind.in_(("manual_topup", "credit")),
            BillingPayment.status == "RECEIVED",
            BillingPayment.currency == currency,
        )
    )).one()
    if first is None:
        return CreditStatus(Decimal(total or 0).quantize(Decimal("0.01")), exhausted=False)
    if first.tzinfo is None:
        first = first.replace(tzinfo=UTC)
    used = await db.scalar(select(func.sum(UsageRecord.estimated_cost_usd)).where(
        UsageRecord.user_id == user_id, UsageRecord.occurred_at >= first,
    ))
    # Round down so an account shown as $0.00 is also treated as empty.
    balance = (Decimal(total or 0) - Decimal(used or 0)).quantize(Decimal("0.01"), rounding=ROUND_FLOOR)
    return CreditStatus(balance, exhausted=balance <= 0)


async def credit_balance(db: AsyncSession, user_id: uuid.UUID) -> Decimal:
    return (await credit_status(db, user_id)).balance


async def ensure_credit(db: AsyncSession, user_id: uuid.UUID) -> None:
    credit = await credit_status(db, user_id)
    if credit.exhausted:
        raise InsufficientCreditError(
            "Your credit has run out. Please top up to continue.",
            details={"credit_balance_usd": str(credit.balance)},
        )


async def manual_topup(
    db: AsyncSession, *, user_id: uuid.UUID, amount: Decimal, request_id: uuid.UUID,
    admin_id: uuid.UUID | None, context: RequestContext | None = None,
) -> BillingPayment:
    currency = await pricing_currency(db)
    try:
        _, value = credit_charge(amount, currency)
    except ValueError as exc:
        raise ValidationFailedError(str(exc)) from exc
    if value != amount:
        raise ValidationFailedError(f"Enter a {currency} amount with no more than two decimal places.")

    # Serialize submissions for the recipient. A retry of the same request must
    # return its original receipt without increasing the balance again.
    if await db.scalar(select(User.id).where(User.id == user_id).with_for_update()) is None:
        raise NotFoundError("User not found.")
    reference = ("manual-" if admin_id else "batch-") + request_id.hex
    previous = await db.scalar(select(BillingPayment).where(BillingPayment.reference == reference))
    if previous is not None:
        if (previous.user_id, previous.received_by, previous.amount) != (user_id, admin_id, value):
            raise ConflictError("This top-up reference has already been used.")
        return previous

    now = datetime.now(UTC)
    payment = BillingPayment(
        user_id=user_id, reference=reference, kind="manual_topup", label="Manual top-up",
        amount=value, currency=currency, status="RECEIVED", received_by=admin_id,
        created_at=now, updated_at=now, received_at=now, timezone="UTC",
    )
    db.add(payment)
    await record_audit(
        db, "billing.manual_topup", actor_id=admin_id, actor_type="user" if admin_id else "system",
        resource_type="user", resource_id=user_id, context=context,
        details={"reference": reference, "amount": f"{value:.2f}", "currency": currency,
                 "created_at": now.isoformat(), "timezone": "UTC"},
    )
    await db.flush()
    return payment
