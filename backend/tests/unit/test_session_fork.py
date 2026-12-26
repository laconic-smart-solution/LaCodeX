"""Fork from here: the copied history and Claude Code's transcript stop at the same message."""

import json
import uuid
from datetime import UTC, datetime

import pytest
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.claude.fork import copied_events, find_cut, find_message, fork_point, fork_transcript, read_entries
from app.claude.sessions import ClaudeAgentService, transcript_path
from app.database.base import Base
from app.models import AuditLog, CodingSession, SessionEvent, User
from app.schemas.sessions import SessionFork


def _event(seq, kind, **data):
    return SessionEvent(id=uuid.uuid4(), session_id=uuid.uuid4(), sequence=seq, type=kind, data=data,
                        created_at=datetime.now(UTC))


def _entry(kind, content, *, message_id=None, **extra):
    message = {"role": kind, "content": content}
    if message_id:
        message["id"] = message_id
    return {"type": kind, "uuid": str(uuid.uuid4()), "message": message, **extra}


TOOL = {"type": "tool_use", "id": "toolu_1", "name": "Bash", "input": {}}


@pytest.fixture
def events():
    return [
        _event(1, "user_message", content="hi", client_event_id="live-1"),
        _event(2, "session_status", status="RUNNING"),
        _event(3, "assistant_message", content="Let me look.", message_id="msg_1"),
        _event(4, "tool_call", tool_use_id="toolu_1", name="Bash"),
        _event(5, "permission_request", approval_id="a1"),
        _event(6, "permission_resolved", approval_id="a1", status="APPROVED"),
        _event(7, "tool_result", tool_use_id="toolu_1", content="ok"),
        _event(8, "assistant_message", content="From a helper", message_id="msg_h", parent_tool_use_id="toolu_1"),
        _event(9, "assistant_message", content="Done.", message_id="msg_2"),
        _event(10, "usage", estimated_cost_usd="1"),
        _event(11, "session_completed", is_error=False),
        _event(12, "user_message", content="hi", attachments=[{"path": "x"}]),
        _event(13, "assistant_message", content="Hello again.", message_id="msg_3"),
    ]


@pytest.fixture
def transcript():
    entries = [
        {"type": "queue-operation"},
        _entry("user", "hi"),
        _entry("user", "a note", isMeta=True),
        _entry("assistant", [{"type": "thinking", "thinking": "hm"}], message_id="msg_1"),
        _entry("assistant", [{"type": "text", "text": "Let me look."}], message_id="msg_1"),
        _entry("assistant", [TOOL], message_id="msg_1"),
        _entry("user", [{"type": "tool_result", "tool_use_id": "toolu_1", "content": "ok"}]),
        _entry("assistant", [{"type": "text", "text": "Done."}], message_id="msg_2"),
        _entry("user", "hi\n\nThe user attached these files. They are saved"),
        _entry("assistant", [{"type": "text", "text": "Hello again."}], message_id="msg_3"),
    ]
    for before, after in zip(entries[1:], entries[2:], strict=False):
        after["parentUuid"] = before["uuid"]
    return entries


@pytest.mark.parametrize(("seq", "cut"), [(1, 1), (3, 4), (9, 7), (12, 8), (13, 9)])
def test_history_and_transcript_are_cut_at_the_same_message(events, transcript, seq, cut):
    index = find_message(events, str(events[seq - 1].id))
    assert index == seq - 1
    assert find_cut(transcript, fork_point(events, index)) == cut


def test_message_lookup(events):
    assert find_message(events, "live-1") == 0
    assert find_message(events, str(events[7].id)) is None, "a sub-agent's message is not part of the main chat"
    assert find_message(events, str(events[3].id)) is None
    assert find_message(events, "missing") is None


def test_prompt_with_a_hidden_secret_is_found_by_its_reply(events, transcript):
    events[0].data["content"] = "use [REDACTED]"
    transcript[1]["message"]["content"] = "use sk-ant-real"
    assert find_cut(transcript, fork_point(events, 0)) == 1


def test_unknown_message_is_refused_instead_of_copying_everything(events, transcript):
    events[8].data["message_id"] = "msg_gone"
    assert find_cut(transcript, fork_point(events, 8)) is None
    events[8].data["message_id"] = None
    assert find_cut(transcript, fork_point(events, 8)) is None
    events[0].data["content"] = "never sent"
    assert find_cut(transcript, fork_point(events, 0)) is None


def test_copied_history_is_renumbered_and_has_no_open_work(events):
    sid = uuid.uuid4()
    copies = copied_events(events, 8, sid)
    assert [e.sequence for e in copies] == list(range(1, len(copies) + 1))
    assert {e.session_id for e in copies} == {sid}
    assert not {e.id for e in copies} & {e.id for e in events}
    assert not {"usage", "session_status"} & {e.type for e in copies}
    assert copies[-1].data["content"] == "Done."
    assert "client_event_id" not in copies[0].data and events[0].data["client_event_id"] == "live-1"
    # Cut while the tool still waits for approval.
    assert [e.type for e in copied_events(events[:5], 4, sid)] == ["user_message", "assistant_message"]


async def test_transcript_file_is_forked_and_the_original_is_unchanged(tmp_path, events, transcript):
    sdk_id = str(uuid.uuid4())
    source = tmp_path / f"{sdk_id}.jsonl"
    source.write_text("\n".join(json.dumps(e) for e in transcript) + '\n{"type": "user", "uu', encoding="utf-8")
    before = source.read_bytes()

    forked = await fork_transcript(source, sdk_id, str(tmp_path), fork_point(events, 2))

    assert source.read_bytes() == before
    entries = [e for e in read_entries(tmp_path / f"{forked}.jsonl") if e["type"] in ("user", "assistant")]
    assert [e["message"]["content"] for e in entries] == [e["message"]["content"] for e in transcript[1:5]]
    assert {e["sessionId"] for e in entries} == {forked}
    assert [e["parentUuid"] for e in entries[1:]] == [e["uuid"] for e in entries[:-1]]


async def test_fork_creates_a_second_session_and_keeps_the_first(tmp_path, events, transcript):
    engine = create_async_engine("sqlite+aiosqlite://")
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    user = User(id=uuid.uuid4())
    sdk_id = str(uuid.uuid4())
    file = transcript_path(tmp_path, tmp_path, sdk_id)
    file.parent.mkdir(parents=True)
    file.write_text("\n".join(json.dumps(e) for e in transcript), encoding="utf-8")
    source = CodingSession(id=uuid.uuid4(), user_id=user.id, workspace_id=uuid.uuid4(), project_id=uuid.uuid4(),
                           title="demo", location="server", model="claude", status="RUNNING", sdk_session_id=sdk_id,
                           last_sequence=len(events), runtime_metadata={"cwd": str(tmp_path),
                                                                        "claude_config_dir": str(tmp_path)})
    for ev in events:
        ev.session_id = source.id
    try:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all, tables=[
                CodingSession.__table__, SessionEvent.__table__, AuditLog.__table__])
        async with sessions() as db:
            db.add_all([source, *events])
            await db.commit()
            agent = ClaudeAgentService(db, None, None, None, None, None)
            forked, _ = await agent.fork(user, source, SessionFork(event_id=str(events[8].id), title="demo (fork)"), None)
            assert (forked.title, forked.status, forked.turn_count) == ("demo (fork)", "CREATED", 0)
            assert forked.sdk_session_id != sdk_id and agent.resumable(forked)
            rows = (await db.scalars(select(SessionEvent).where(SessionEvent.session_id == forked.id)
                                     .order_by(SessionEvent.sequence))).all()
            assert rows[-1].data["content"] == "Done." and forked.last_sequence == rows[-1].sequence == len(rows)
            await db.refresh(source)
            assert (source.title, source.status, source.sdk_session_id) == ("demo", "RUNNING", sdk_id)
            count = await db.scalar(select(func.count()).where(SessionEvent.session_id == source.id))
            assert count == len(events)
    finally:
        await engine.dispose()
