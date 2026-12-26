"""Turn Claude Code's running totals into the usage of a single turn.

Every ResultMessage reports ``model_usage`` and ``total_cost_usd`` for the whole conversation so far,
including spend restored when the conversation is resumed. Adding those up counts early turns again on
every later turn, so only the difference from the previous total may be recorded.
"""

from __future__ import annotations

import json
from collections.abc import Mapping
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any

TOKENS = ("input_tokens", "output_tokens", "cache_read_tokens", "cache_creation_tokens")
COUNTERS = (*TOKENS, "estimated_cost_usd")
TURN = {"cost_scope": "turn"}  # marks numbers that cover one turn only
_CENT_FRACTION = Decimal("0.000001")

Totals = dict[str, dict[str, Any]]


def model_totals(model_usage: Mapping[str, Any] | None) -> Totals:
    """Claude Code's per-model counters under our own column names."""
    return {model: {
        "input_tokens": int(mu.get("inputTokens", 0) or 0),
        "output_tokens": int(mu.get("outputTokens", 0) or 0),
        "cache_read_tokens": int(mu.get("cacheReadInputTokens", 0) or 0),
        "cache_creation_tokens": int(mu.get("cacheCreationInputTokens", 0) or 0),
        "estimated_cost_usd": Decimal(str(mu.get("costUSD", 0) or 0)),
    } for model, mu in (model_usage or {}).items()}


def is_empty(totals: Totals) -> bool:
    return not any(row[c] for row in totals.values() for c in COUNTERS)


def continues(previous: Totals, current: Totals) -> bool:
    """False when a counter went down, which only happens after the totals started over."""
    return all(model in current and all(current[model][c] >= row[c] for c in COUNTERS)
               for model, row in previous.items())


def difference(previous: Totals, current: Totals) -> Totals:
    out: Totals = {}
    for model, row in current.items():
        before = previous.get(model)
        share = {c: row[c] - (before[c] if before else 0) for c in COUNTERS}
        share["estimated_cost_usd"] = Decimal(share["estimated_cost_usd"]).quantize(_CENT_FRACTION)
        if any(share.values()):
            out[model] = share
    return out


def cost_since(previous: Decimal | None, current: Decimal) -> Decimal:
    """The same rule for a lone cost total."""
    return current if previous is None or current < previous else current - previous


class TurnMeter:
    """Follows one open Claude Code process. ``baseline`` is what it restored when it started."""

    def __init__(self, baseline: Totals | None = None) -> None:
        self.previous: Totals = baseline or {}
        self.sdk_session_id: str | None = None

    def turn_rows(self, result: Any) -> list[dict[str, Any]]:
        """Per-model usage rows for the turn that just ended."""
        session_id = getattr(result, "session_id", None)
        if self.sdk_session_id and session_id != self.sdk_session_id:
            self.previous = {}  # /clear starts the totals over under a new conversation id
        self.sdk_session_id = session_id

        current = model_totals(getattr(result, "model_usage", None))
        if not current:
            return self._without_models(result)
        if is_empty(current):  # a crash can report zeros; nothing was spent that we know of
            return []
        previous = self.previous if continues(self.previous, current) else {}
        self.previous = current
        return [{"model": model, **row} for model, row in difference(previous, current).items()]

    def _without_models(self, result: Any) -> list[dict[str, Any]]:
        # ``usage`` already covers this turn only; ``total_cost_usd`` is still a running total.
        usage = getattr(result, "usage", None)
        if not usage:
            return []
        known = sum((row["estimated_cost_usd"] for row in self.previous.values()), Decimal(0))
        total = Decimal(str(getattr(result, "total_cost_usd", 0) or 0))
        row = {
            "model": "unknown",
            "input_tokens": int(usage.get("input_tokens", 0) or 0),
            "output_tokens": int(usage.get("output_tokens", 0) or 0),
            "cache_read_tokens": int(usage.get("cache_read_input_tokens", 0) or 0),
            "cache_creation_tokens": int(usage.get("cache_creation_input_tokens", 0) or 0),
            "estimated_cost_usd": cost_since(known, total) if total else Decimal(0),
        }
        return [row] if any(row[c] for c in COUNTERS) else []


def saved_totals(transcript: Path, sdk_session_id: str) -> Totals:
    """The totals Claude Code restores when it resumes this transcript.

    It saves them as ``cost-state`` lines and uses the last valid one for the conversation. Reading the
    same line keeps us right after an idle restart, a crash or a fork.
    """
    found: Totals = {}
    try:
        with transcript.open(encoding="utf-8", errors="replace") as fh:
            for line in fh:
                if '"cost-state"' not in line:
                    continue
                try:
                    entry = json.loads(line)
                    if entry.get("type") == "cost-state" and entry.get("sessionId") == sdk_session_id:
                        found = model_totals(entry["modelUsage"])
                except (ValueError, TypeError, KeyError, AttributeError, InvalidOperation):
                    continue
    except OSError:
        return {}
    return found
