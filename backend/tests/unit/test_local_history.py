import uuid
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.claude.sessions import ClaudeSessionService
from app.core.config import Settings
from app.database.base import Base
from app.models import CodingSession, SessionEvent, UsageRecord, User
from app.schemas.sessions import LocalEventBatchIn


async def test_local_answer_and_usage_survive_reopening():
    engine = create_async_engine("sqlite+aiosqlite://")
    sessions = async_sessionmaker(engine)
    settings = Settings.model_construct()
    user = User(id=uuid.uuid4())
    sid = uuid.uuid4()
    answer = "Here is the website. " + "x" * 4100
    counts = dict(input_tokens=10, output_tokens=901, cache_read_tokens=8, cache_creation_tokens=12)
    batch = LocalEventBatchIn.model_validate({"events": [
        {"client_event_id": str(uuid.uuid4()), "type": kind, "data": data}
        for kind, data in [
            ("assistant_message", {"content": answer}),
            ("usage", {**counts, "estimated_cost_usd": "0.116000", "access_token": "private"}),
            ("session_completed", {"is_error": False}),
            ("session_status", {"status": "COMPLETED"}),
        ]
    ]})
    try:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all, tables=[
                CodingSession.__table__, SessionEvent.__table__, UsageRecord.__table__,
            ])
        async with sessions.begin() as db:
            session = CodingSession(id=sid, user_id=user.id, workspace_id=uuid.uuid4(), title="demo",
                                    location="local", model="claude", status="RUNNING")
            db.add(session)
            await db.flush()
            service = ClaudeSessionService(db, settings)
            assert await service.ingest_local_events(user, session, batch, None) == (4, 0, 4)

        async with sessions.begin() as db:
            session = await db.get(CodingSession, sid)
            assert session.status == "COMPLETED"
            assert session.turn_count == 1
            assert (session.total_input_tokens, session.total_output_tokens) == (10, 901)
            assert session.estimated_cost_usd == Decimal("0.116000")
            service = ClaudeSessionService(db, settings)
            assert await service.ingest_local_events(user, session, batch, None) == (0, 4, 4)
            history = (await db.scalars(select(SessionEvent).order_by(SessionEvent.sequence))).all()
            assert [row.type for row in history] == [ev.type for ev in batch.events]
            assert history[0].data["content"] == answer
            assert history[0].data["client_event_id"] == batch.events[0].client_event_id
            assert history[1].data["access_token"] == "[REDACTED]"
            usage = (await db.scalars(select(UsageRecord))).one()
            for name, value in counts.items():
                assert history[1].data[name] == getattr(usage, name) == value
    finally:
        await engine.dispose()
