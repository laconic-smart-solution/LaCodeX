"""Correct usage saved before each turn was charged only for itself.

Claude Code reports running totals. Older versions of this app saved each total as if it were the cost
of one turn, so long chats were counted many times over. Budgets and credit are calculated from these
records, so they are right again as soon as the records are.

Start the updated app first, then run from the backend folder:

  .venv\\Scripts\\python.exe -m scripts.fix_usage_totals            shows the changes, saves nothing
  .venv\\Scripts\\python.exe -m scripts.fix_usage_totals --apply    saves them

It is safe to run again. The old numbers stay in each record's metadata under "before_fix".
"""

from __future__ import annotations

import argparse
import asyncio
import sys
import uuid
from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass, field
from decimal import Decimal
from typing import Any

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.billing.credits import credit_status
from app.claude.events import EventType
from app.database.session import Database
from app.models import CodingSession, SessionEvent, UsageRecord, User
from app.models.enums import CostSource
from app.usage.running_total import COUNTERS, TOKENS, TURN, Totals, continues, difference, is_empty
from app.usage.service import month_start

ZERO: dict[str, Any] = {**dict.fromkeys(TOKENS, 0), "estimated_cost_usd": Decimal(0)}


@dataclass
class Report:
    sessions: list[tuple[str, int, Decimal, Decimal]] = field(default_factory=list)
    uncertain: list[str] = field(default_factory=list)
    unlinked: int = 0
    unlinked_cost: Decimal = Decimal(0)
    changed: int = 0
    users: set[uuid.UUID] = field(default_factory=set)


def original(row: UsageRecord) -> dict[str, Any]:
    """The running totals as first saved, also after this script has corrected the row."""
    before = (row.metadata_ or {}).get("before_fix")
    if before:
        return {**{c: int(before[c]) for c in TOKENS}, "estimated_cost_usd": Decimal(before["estimated_cost_usd"])}
    return {**{c: int(getattr(row, c) or 0) for c in TOKENS}, "estimated_cost_usd": Decimal(row.estimated_cost_usd or 0)}


def _came_after(earlier: Totals, current: Totals) -> bool:
    def sent(totals: Totals) -> int:
        return sum(row["input_tokens"] for row in totals.values())

    # Every turn sends something, so an equal input count means it did not build on that total.
    return continues(earlier, current) and (sent(current) > sent(earlier) or not sent(current))


def turn_shares(snapshots: Sequence[Totals]) -> tuple[list[Totals], bool]:
    """What each running total added. The flag tells that a total went down along the way."""
    shares: list[Totals] = []
    history: list[Totals] = []
    dropped = False
    for current in snapshots:
        if is_empty(current):
            shares.append({})
            continue
        base = history[-1] if history else {}
        if not continues(base, current):
            # Claude Code was cut off and went on from an earlier save, or from nothing.
            dropped = True
            base = next((h for h in reversed(history) if _came_after(h, current)), {})
        shares.append(difference(base, current))
        history.append(current)
    return shares, dropped


def _is_local(row: UsageRecord) -> bool:
    return (row.external_id or "").startswith("local:")


def _session_id(row: UsageRecord) -> uuid.UUID | None:
    if row.session_id:
        return row.session_id
    # The link is cleared when a chat is deleted, but a desktop record still names its chat.
    return uuid.UUID(row.external_id.split(":")[1]) if _is_local(row) else None


def _correct(rows: list[UsageRecord], order: dict[str, int]) -> tuple[dict[str, Any], int, bool]:
    """Correct one chat's records and return what was taken off."""
    local = _is_local(rows[0])
    turns: dict[str, list[UsageRecord]] = defaultdict(list)
    for row in rows:
        turns[(row.external_id or str(row.id)).rsplit(":", 1)[0]].append(row)
    ordered = sorted(turns.items(), key=lambda t: (t[1][0].occurred_at, order.get(t[0].rsplit(":", 1)[-1], 0)))

    if local:  # one record per turn; its tokens were already right
        snapshots = [{"chat": {**ZERO, "estimated_cost_usd": original(group[0])["estimated_cost_usd"]}}
                     for _, group in ordered]
    else:
        snapshots = [{row.model: original(row) for row in group} for _, group in ordered]
    shares, dropped = turn_shares(snapshots)

    removed = dict(ZERO)
    changed = 0
    for (_, group), share in zip(ordered, shares, strict=True):
        for row in group:
            if (row.metadata_ or {}).get("before_fix"):
                continue
            old = original(row)
            if local:
                new = {**old, "estimated_cost_usd": share.get("chat", ZERO)["estimated_cost_usd"]}
            else:
                new = share.get(row.model, ZERO)
            row.metadata_ = {**(row.metadata_ or {}), **TURN, "before_fix": {c: str(old[c]) for c in COUNTERS}}
            changed += any(old[c] != new[c] for c in COUNTERS)
            for c in COUNTERS:
                removed[c] += old[c] - new[c]
                setattr(row, c, new[c])
    return removed, changed, dropped


async def repair(db: AsyncSession) -> Report:
    report = Report()
    rows = (await db.scalars(select(UsageRecord).where(
        UsageRecord.cost_source == CostSource.CLAUDE_CODE_ESTIMATE.value).order_by(UsageRecord.occurred_at))).all()
    chats: dict[uuid.UUID, list[UsageRecord]] = defaultdict(list)
    for row in rows:
        meta = row.metadata_ or {}
        if meta.get("cost_scope") == "turn" and not meta.get("before_fix"):
            continue  # saved by the updated app
        # "unknown" rows held the tokens of one turn and no model totals to compare with.
        session_id = None if row.model == "unknown" and not _is_local(row) else _session_id(row)
        if session_id is None:
            report.unlinked += 1
            report.unlinked_cost += Decimal(row.estimated_cost_usd or 0)
            continue
        chats[session_id].append(row)

    for session_id, group in chats.items():
        if all((row.metadata_ or {}).get("before_fix") for row in group):
            continue
        order: dict[str, int] = {}
        if _is_local(group[0]):
            events = (await db.scalars(select(SessionEvent).where(
                SessionEvent.session_id == session_id, SessionEvent.type == EventType.USAGE))).all()
            order = {str(e.data.get("client_event_id")): int(e.sequence) for e in events}
        before = sum((Decimal(r.estimated_cost_usd or 0) for r in group), Decimal(0))
        removed, changed, dropped = _correct(group, order)
        await db.execute(update(CodingSession).where(CodingSession.id == session_id).values(
            total_input_tokens=CodingSession.total_input_tokens - removed["input_tokens"],
            total_output_tokens=CodingSession.total_output_tokens - removed["output_tokens"],
            estimated_cost_usd=CodingSession.estimated_cost_usd - removed["estimated_cost_usd"],
        ).execution_options(synchronize_session=False))
        report.sessions.append((str(session_id), len(group), before, before - removed["estimated_cost_usd"]))
        report.changed += changed
        report.users.add(group[0].user_id)
        if dropped:
            report.uncertain.append(str(session_id))
    await db.flush()
    return report


async def _user_lines(db: AsyncSession) -> dict[uuid.UUID, tuple[str, Decimal, Decimal]]:
    since = month_start()
    spent: dict[uuid.UUID, Decimal] = defaultdict(Decimal)
    for user_id, cost in (await db.execute(select(UsageRecord.user_id, UsageRecord.estimated_cost_usd)
                                           .where(UsageRecord.occurred_at >= since))).all():
        spent[user_id] += Decimal(cost or 0)
    names = (await db.execute(select(User.id, User.username))).all()
    return {uid: (name or str(uid), spent[uid], (await credit_status(db, uid)).balance) for uid, name in names}


async def main(apply: bool) -> None:
    database = Database()
    s = database.settings
    print(f"Database: {s.db_type} {s.db_host}:{s.db_port}/{s.db_name}")
    try:
        async with database.sessionmaker() as db:
            before = await _user_lines(db)
            report = await repair(db)
            after = await _user_lines(db)

            print(f"\n{'Chat':38}{'Records':>8}{'Saved':>12}{'Correct':>12}")
            for sid, count, old, new in sorted(report.sessions, key=lambda r: r[3] - r[2]):
                print(f"{sid:38}{count:>8}{old:>12.4f}{new:>12.4f}")
            print(f"\n{'User':30}{'This month':>12}{'Correct':>12}{'Credit':>12}{'Correct':>12}")
            for uid in report.users:
                name, spent, credit = before.get(uid, (str(uid), Decimal(0), Decimal(0)))
                _, spent_now, credit_now = after.get(uid, (name, Decimal(0), Decimal(0)))
                print(f"{name[:29]:30}{spent:>12.4f}{spent_now:>12.4f}{credit:>12.2f}{credit_now:>12.2f}")
            if report.uncertain:
                print("\nThe saved total went down once in these chats, so the result is a close estimate:")
                print("\n".join(f"  {sid}" for sid in report.uncertain))
            if report.unlinked:
                print(f"\nNot changed: {report.unlinked} records (${report.unlinked_cost:.4f}) cannot be matched to a chat,"
                      " for example because it was deleted.")
            if apply:
                await db.commit()
                print(f"\nSaved. {report.changed} records corrected.")
            else:
                await db.rollback()
                print(f"\nPreview only, nothing was saved. {report.changed} records would change. Add --apply to save.")
    finally:
        await database.dispose()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Correct usage that was counted more than once.")
    parser.add_argument("--apply", action="store_true", help="save the changes instead of only showing them")
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    asyncio.run(main(parser.parse_args().apply))
