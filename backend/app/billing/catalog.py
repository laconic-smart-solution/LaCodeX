"""Prices the pricing site is allowed to charge. The browser does not set the amount."""

from __future__ import annotations

from decimal import Decimal, InvalidOperation, ROUND_HALF_UP

PLANS: dict[str, tuple[str, Decimal]] = {
    "personal": ("Personal workspace, 30 days", Decimal("40")),
    "studio": ("Studio workspace, 30 days", Decimal("70")),
    "office": ("Office workspace, 30 days", Decimal("100")),
}

# USD per million tokens. Same published rates as pricing/src/rates.ts.
_RATES: dict[str, tuple[str, Decimal, Decimal]] = {
    "haiku-5-5": ("Claude Haiku 5.5", Decimal("0.1"), Decimal("0.5")),
    "sonnet-5-5": ("Claude Sonnet 5.5", Decimal("2"), Decimal("10")),
    "opus-5-5": ("Claude Opus 5.5", Decimal("4"), Decimal("20")),
}

_CENT = Decimal("0.01")


def _money(amount: Decimal) -> Decimal:
    return amount.quantize(_CENT, rounding=ROUND_HALF_UP)


def plan_charge(plan_id: str) -> tuple[str, Decimal]:
    try:
        label, price = PLANS[plan_id]
    except KeyError as exc:
        raise ValueError("Choose Personal, Studio, or Office.") from exc
    return label, price


CREDIT_MIN = Decimal("1")
CREDIT_MAX = Decimal("100000")


def credit_charge(amount: Decimal | int | float | str) -> tuple[str, Decimal]:
    try:
        value = _money(Decimal(str(amount)))
    except (InvalidOperation, ValueError) as exc:
        raise ValueError("Enter a credit amount.") from exc
    if value < CREDIT_MIN:
        raise ValueError("Enter a credit amount of at least 1 USD.")
    if value > CREDIT_MAX:
        raise ValueError("That credit amount is above the maximum.")
    return f"Top up credit, {value} USD", value


def token_charge(model_id: str, tokens: int) -> tuple[str, Decimal]:
    if tokens < 1:
        raise ValueError("Enter a token amount.")
    try:
        name, input_rate, output_rate = _RATES[model_id]
    except KeyError as exc:
        raise ValueError("Choose a model.") from exc
    incoming = round(tokens * 5 / 6)
    outgoing = tokens - incoming
    amount = _money((Decimal(incoming) / Decimal(1_000_000)) * input_rate + (Decimal(outgoing) / Decimal(1_000_000)) * output_rate)
    if amount < _CENT:
        raise ValueError("That token amount is below the minimum charge.")
    credits = Decimal(tokens) / Decimal(1000)
    label = f"{name}, {tokens:,} tokens, {credits:,.3f} credits"
    return label, amount
