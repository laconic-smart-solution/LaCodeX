import uuid
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from types import SimpleNamespace

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.database.base import Base
from app.models import BillingPayment, CodingSession, SessionEvent, UsageRecord, User
from scripts.fix_usage_totals import main, repair

START = datetime(2026, 12, 1, tzinfo=UTC)
USER = uuid.uuid4()


@pytest.fixture
async def sessions():
    engine = create_async_engine("sqlite+aiosqlite://")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all, tables=[
            CodingSession.__table__, SessionEvent.__table__, UsageRecord.__table__])
    yield async_sessionmaker(engine, expire_on_commit=False)
    await engine.dispose()


def _row(sid, minute, cost, tokens, *, model="sonnet", ext=None, i=0, **extra):
    return UsageRecord(id=uuid.uuid4(), user_id=USER, session_id=sid, model=model, input_tokens=tokens,
                       output_tokens=tokens, cache_read_tokens=tokens, cache_creation_tokens=tokens,
                       estimated_cost_usd=Decimal(str(cost)),
                       external_id=f"{ext or uuid.uuid4()}:{i}", occurred_at=START + timedelta(minutes=minute),
                       **{"metadata_": {}, "cost_source": "CLAUDE_CODE_ESTIMATE", **extra})


def _chat(rows, location="server"):
    return CodingSession(id=rows[0].session_id, user_id=USER, workspace_id=uuid.uuid4(), project_id=uuid.uuid4(), title="demo", model="sonnet",
                         location=location, status="COMPLETED",
                         total_input_tokens=sum(r.input_tokens for r in rows),
                         total_output_tokens=sum(r.output_tokens for r in rows),
                         estimated_cost_usd=sum(r.estimated_cost_usd for r in rows))


async def _run(sessions, rows, location="server"):
    async with sessions.begin() as db:
        db.add(_chat(rows, location))
        db.add_all(rows)
    async with sessions.begin() as db:
        report = await repair(db)
    async with sessions() as db:
        chat = await db.get(CodingSession, rows[0].session_id)
        saved = (await db.scalars(select(UsageRecord).order_by(UsageRecord.occurred_at))).all()
    return report, chat, saved


@pytest.mark.parametrize(("totals", "expected"), [
    ((0.0569, 0.117, 0.1225, 0.1297), "0.1297"),
    ((0.0866, 0.1114, 0.1197), "0.1197"),
    ((0.0579, 0.1182, 0.1778), "0.1778"),
])
async def test_real_chats_end_at_claudes_total(sessions, totals, expected):
    sid = uuid.uuid4()
    rows = [_row(sid, i, cost, 10 * (i + 1)) for i, cost in enumerate(totals)]
    report, chat, saved = await _run(sessions, rows)
    assert chat.estimated_cost_usd == sum(r.estimated_cost_usd for r in saved) == Decimal(expected)
    assert chat.total_input_tokens == 10 * len(totals)
    assert saved[1].metadata_["before_fix"]["estimated_cost_usd"].rstrip("0") == str(totals[1])
    assert not report.uncertain

    async with sessions.begin() as db:  # a second run changes nothing
        again = await repair(db)
        assert again.sessions == [] and again.changed == 0
        assert (await db.get(CodingSession, sid)).estimated_cost_usd == Decimal(expected)


async def test_total_that_went_down_is_flagged(sessions):
    sid = uuid.uuid4()
    # Real costs and input counts. The fourth turn starts at 2 again, like the first one.
    totals = [(0.0579, 2), (0.066, 8), (0.0789, 16), (0.0693, 2), (0.0789, 6), (0.1436, 10), (0.2095, 12)]
    report, chat, _ = await _run(sessions, [_row(sid, i, c, t) for i, (c, t) in enumerate(totals)])
    assert report.uncertain == [str(sid)]
    assert chat.estimated_cost_usd == Decimal("0.0789") + Decimal("0.2095")


async def test_several_models_new_rows_and_leftovers(sessions):
    sid = uuid.uuid4()
    rows = [
        _row(sid, 0, 0.1, 10, ext="a"),
        _row(sid, 1, 0.2, 20, ext="b"), _row(sid, 1, 0.01, 3, ext="b", i=1, model="haiku"),
        _row(sid, 2, 0.3, 30, ext="c"), _row(sid, 2, 0.01, 3, ext="c", i=1, model="haiku"),
        _row(sid, 3, 0.05, 4, ext="d", metadata_={"cost_scope": "turn"}),  # saved by the updated app
    ]
    async with sessions.begin() as db:
        db.add(_row(None, 0, 9, 1))  # its chat was deleted
        db.add(_row(None, 0, 0, 1, ext="llmproxy:x", cost_source="LITELLM_ESTIMATE"))
    report, chat, saved = await _run(sessions, rows)
    assert chat.estimated_cost_usd == Decimal("0.36") and chat.total_input_tokens == 37
    assert report.unlinked == 1 and report.unlinked_cost == Decimal(9)
    assert sum(r.estimated_cost_usd for r in saved if r.session_id) == Decimal("0.36")


async def test_desktop_chats_keep_their_tokens(sessions):
    sid = uuid.uuid4()
    ids = [str(uuid.uuid4()) for _ in range(3)]
    # Both later turns arrived in one upload, so only the chat history knows their order.
    rows = [_row(sid, minute, cost, 100 - i, ext=f"local:{sid}:{ids[i]}")
            for i, (minute, cost) in enumerate([(0, 0.1), (1, 0.25), (1, 0.3)])]
    async with sessions.begin() as db:
        for i, cid in enumerate(ids):
            db.add(SessionEvent(id=uuid.uuid4(), session_id=sid, sequence=i + 1, type="usage",
                                data={"client_event_id": cid}))
    _, chat, saved = await _run(sessions, [rows[0], rows[2], rows[1]], "local")
    assert chat.estimated_cost_usd == Decimal("0.3")
    assert chat.total_input_tokens == 100 + 99 + 98
    assert sorted(r.estimated_cost_usd for r in saved) == [Decimal("0.05"), Decimal("0.1"), Decimal("0.15")]


@pytest.mark.parametrize("apply", [False, True])
async def test_the_command_previews_first_and_corrects_budget_and_credit(tmp_path, monkeypatch, capsys, apply):
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'demo.db'}")
    factory = async_sessionmaker(engine, expire_on_commit=False)
    now = datetime.now(UTC)
    sid = uuid.uuid4()
    rows = [_row(sid, 0, cost, i + 1) for i, cost in enumerate((1, 3, 4))]
    for i, row in enumerate(rows):
        row.occurred_at = now + timedelta(seconds=i)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all, tables=[
            CodingSession.__table__, SessionEvent.__table__, UsageRecord.__table__, User.__table__,
            BillingPayment.__table__])
    async with factory.begin() as db:
        db.add_all([_chat(rows), *rows])
        db.add(User(id=USER, employee_id="E1", username="will", display_name="Will", email="will@example.com"))
        db.add(BillingPayment(id=uuid.uuid4(), user_id=USER, kind="manual_topup", status="RECEIVED", amount=Decimal(10),
                              currency="USD", received_at=now - timedelta(hours=1), reference="r", label="Top-up"))

    async def usd(_db):
        return "USD"

    monkeypatch.setattr("app.billing.credits.pricing_currency", usd)
    monkeypatch.setattr("scripts.fix_usage_totals.Database", lambda: SimpleNamespace(
        settings=SimpleNamespace(db_type="sqlite", db_host="here", db_port=0, db_name="demo"),
        sessionmaker=factory, dispose=engine.dispose))
    await main(apply)

    line = next(row.split() for row in capsys.readouterr().out.splitlines() if row.startswith("will"))
    assert line == ["will", "8.0000", "4.0000", "2.00", "6.00"]
    async with factory() as db:
        assert (await db.get(CodingSession, sid)).estimated_cost_usd == (4 if apply else 8)
    await engine.dispose()
