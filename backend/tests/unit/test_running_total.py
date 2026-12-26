import json
import uuid
from decimal import Decimal
from types import SimpleNamespace

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.claude.runner import AgentRunner
from app.claude.sessions import ClaudeSessionService
from app.claude.translate import MessageTranslator
from app.core.config import Settings
from app.database.base import Base
from app.models import CodingSession, SessionEvent, UsageRecord, User
from app.schemas.sessions import LocalEventBatchIn
from app.usage.running_total import TurnMeter, saved_totals
from tests.fakes import FakeAgentClient

SID = "11111111-2222-4333-8444-555555555555"


def _usage(cost, tokens=0):
    return {"inputTokens": tokens, "outputTokens": tokens, "cacheReadInputTokens": tokens,
            "cacheCreationInputTokens": tokens, "costUSD": cost}


def _result(cost, tokens=0, session_id=SID, **models):
    return SimpleNamespace(session_id=session_id, total_cost_usd=cost, usage={},
                           model_usage={"sonnet": _usage(cost, tokens), **models})


def _cost(rows):
    return sum((r["estimated_cost_usd"] for r in rows), Decimal(0))


@pytest.mark.parametrize("totals", [
    (0.0569, 0.117, 0.1225, 0.1297),  # real sessions from the live site
    (0.0866, 0.1114, 0.1197),
    (0.0579, 0.1182, 0.1778),
])
def test_turns_add_up_to_the_last_total(totals):
    meter = TurnMeter()
    turns = [_cost(meter.turn_rows(_result(t, i * 10))) for i, t in enumerate(totals, 1)]
    assert sum(turns) == Decimal(str(totals[-1]))
    assert turns[1] == Decimal(str(totals[1])) - Decimal(str(totals[0]))


def test_tokens_and_a_model_that_appears_later():
    meter = TurnMeter()
    meter.turn_rows(_result(0.1, 100))
    rows = {r["model"]: r for r in meter.turn_rows(_result(0.3, 150, haiku=_usage(0.01, 7)))}
    assert rows["sonnet"]["input_tokens"] == rows["sonnet"]["cache_read_tokens"] == 50
    assert rows["haiku"]["output_tokens"] == 7
    # A model that was not used this turn adds no row.
    assert [r["model"] for r in meter.turn_rows(_result(0.4, 160, haiku=_usage(0.01, 7)))] == ["sonnet"]


def test_clear_crash_and_restart():
    meter = TurnMeter()
    meter.turn_rows(_result(0.1, 100))
    assert meter.turn_rows(_result(0, 0)) == []  # crash
    assert _cost(meter.turn_rows(_result(0.15, 110))) == Decimal("0.05")
    assert _cost(meter.turn_rows(_result(0.2, 120, session_id="after-clear"))) == Decimal("0.2")
    assert _cost(meter.turn_rows(_result(0.05, 10, session_id="after-clear"))) == Decimal("0.05")


def test_resume_starts_from_the_total_claude_code_saved(tmp_path):
    def line(sid, cost, tokens):
        return json.dumps({"type": "cost-state", "sessionId": sid, "totalCostUSD": cost,
                           "modelUsage": {"sonnet": _usage(cost, tokens)}})

    path = tmp_path / "t.jsonl"
    path.write_text("\n".join([line(SID, 0.1, 10), '{"type":"user"}', line(SID, 0.4, 40), line("other", 9, 900),
                               '{"type":"cost-state","sessionId":"' + SID + '"}', '{"type":"cost-state","ses']),
                    encoding="utf-8")
    meter = TurnMeter(saved_totals(path, SID))
    row, = meter.turn_rows(_result(0.45, 44))
    assert row["estimated_cost_usd"] == Decimal("0.05") and row["input_tokens"] == 4
    assert saved_totals(tmp_path / "missing.jsonl", SID) == {}


async def test_runner_reports_the_cost_of_each_turn(tmp_path):
    options = SimpleNamespace(resume_session_id=None, permission_mode="default", model="m",
                              launch=SimpleNamespace(cwd=tmp_path))
    client = FakeAgentClient(options, SimpleNamespace(prompts=[], created=[], closed=0))
    runner = AgentRunner(SimpleNamespace(), uuid.uuid4(), "lease", uuid.uuid4())
    recorded, events = [], []

    async def on_result(_result, rows, _ctx):
        recorded.append(_cost(rows))

    async def emit(kind, data):
        events.append((kind, data))

    async def nothing(*_args, **_kwargs):
        return None

    runner._on_result, runner._emit = on_result, emit
    runner._set_status = runner._save_sdk_session_id = nothing
    translator = MessageTranslator(tmp_path)
    for prompt in ("one", "two", "three"):
        await runner._turn(client, prompt, translator, {})
    assert recorded == [Decimal("0.0123")] * 3
    done = [d for kind, d in events if kind == "session_completed"]
    assert [d["estimated_cost_usd"] for d in done] == [0.0123] * 3


async def test_older_desktop_apps_are_not_counted_twice():
    engine = create_async_engine("sqlite+aiosqlite://")
    sessions = async_sessionmaker(engine)
    user = User(id=uuid.uuid4())

    def event(kind, cost, **extra):
        return {"client_event_id": str(uuid.uuid4()), "type": kind,
                "data": {"input_tokens": 1, "output_tokens": 1, "estimated_cost_usd": cost, **extra}}

    batches = [
        [event("usage", "0.100000"), event("session_completed", "0.100000"),
         event("usage", "0.250000"), event("session_completed", "0.250000")],
        [event("usage", "0.000000"), event("usage", "0.300000")],
        # The app was updated in the middle of the chat, then the chat went on.
        [event("usage", "0.020000", cost_scope="turn", session_total_cost_usd="0.320000")],
        [event("usage", "0.330000")],
    ]
    try:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all, tables=[
                CodingSession.__table__, SessionEvent.__table__, UsageRecord.__table__])
        async with sessions.begin() as db:
            session = CodingSession(id=uuid.uuid4(), user_id=user.id, workspace_id=uuid.uuid4(), title="demo",
                                    location="local", model="claude", status="RUNNING")
            db.add(session)
            await db.flush()
            service = ClaudeSessionService(db, Settings.model_construct())
            for events in batches:
                await service.ingest_local_events(user, session, LocalEventBatchIn.model_validate({"events": events}), None)
            costs = (await db.scalars(select(UsageRecord.estimated_cost_usd))).all()
            assert sum(costs) == session.estimated_cost_usd == Decimal("0.33")
            done = (await db.scalars(select(SessionEvent).where(SessionEvent.type == "session_completed")
                                     .order_by(SessionEvent.sequence))).all()
            assert [Decimal(d.data["estimated_cost_usd"]) for d in done] == [Decimal("0.1"), Decimal("0.15")]
    finally:
        await engine.dispose()
