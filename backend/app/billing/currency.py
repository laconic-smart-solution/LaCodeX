"""Currencies the pricing page and checkout can use."""

from __future__ import annotations

from typing import Literal

CurrencyCode = Literal["USD", "CNY", "THB", "SGD", "MMK"]
CURRENCIES: tuple[CurrencyCode, ...] = ("USD", "CNY", "THB", "SGD", "MMK")


def normalize_currency(value: str | None) -> CurrencyCode:
    code = (value or "USD").strip().upper()
    return code if code in CURRENCIES else "USD"
