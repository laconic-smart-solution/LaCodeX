"""Fork a session: copy its history up to one message into a new session.

Two things have to be cut at the same message: the event history people see, and Claude Code's own
transcript, which is what the model remembers. Server transcripts are cut here. A local session's
transcript lives on the developer's computer, so the desktop app cuts that one from the ``ForkPoint``
(see ``desktop/src/local/forkTranscript.ts``, which follows the same rules).
"""

from __future__ import annotations

import asyncio
import json
import os
import uuid
from pathlib import Path
from typing import Any

from claude_agent_sdk import InMemorySessionStore, fork_session_via_store, project_key_for_directory

from app.claude.events import EventType
from app.models import SessionEvent
from app.schemas.sessions import ForkPoint
from app.security.redaction import REDACTED

# Status would replay an old "running", and usage would count the original's cost twice.
_NOT_COPIED = {EventType.SESSION_STATUS, EventType.USAGE}
_ATTACHMENT_NOTE = "The user attached these files."


def find_message(events: list[SessionEvent], event_id: str) -> int | None:
    """Index of the message to fork from. A live local event is only known by its desktop id."""
    for i, ev in enumerate(events):
        if str(ev.id) == event_id or ev.data.get("client_event_id") == event_id:
            forkable = ev.type in (EventType.USER_MESSAGE, EventType.ASSISTANT_MESSAGE)
            return i if forkable and not ev.data.get("parent_tool_use_id") else None
    return None


def fork_point(events: list[SessionEvent], index: int) -> ForkPoint:
    """Describe the message in terms that can be found in Claude Code's transcript."""
    target = events[index]
    if target.type == EventType.ASSISTANT_MESSAGE:
        message_id = target.data.get("message_id")
        same = [e for e in events[:index] if e.type == target.type and e.data.get("message_id") == message_id]
        return ForkPoint(role="assistant", message_id=message_id, occurrence=len(same))

    content = str(target.data.get("content") or "").strip()
    same = [e for e in events[:index] if e.type == target.type and str(e.data.get("content") or "").strip() == content]
    # Local history hides secrets and cuts very long prompts, so that text no longer matches the
    # transcript. The reply that follows still identifies the prompt.
    altered = REDACTED in content or content.endswith("chars truncated]")
    reply = None
    if altered:
        for ev in events[index + 1:]:
            if ev.type == EventType.USER_MESSAGE:
                break
            reply = None if ev.data.get("parent_tool_use_id") else (ev.data.get("message_id") or ev.data.get("tool_use_id"))
            if reply:
                break
    return ForkPoint(role="user", text=None if altered else content, occurrence=len(same), reply_id=reply)


def copied_events(events: list[SessionEvent], index: int, session_id: uuid.UUID) -> list[SessionEvent]:
    """The history up to and including the message, renumbered for the new session."""
    kept = events[:index + 1]
    decided = {e.data.get("approval_id") for e in kept if e.type == EventType.PERMISSION_RESOLVED}
    finished = {e.data.get("tool_use_id") for e in kept if e.type == EventType.TOOL_RESULT}
    out: list[SessionEvent] = []
    for ev in kept:
        if ev.type in _NOT_COPIED:
            continue
        # An open approval or a running tool belongs to the original and would never finish here.
        if ev.type == EventType.PERMISSION_REQUEST and ev.data.get("approval_id") not in decided:
            continue
        if ev.type in (EventType.TOOL_CALL, EventType.TOOL_STATUS) and ev.data.get("tool_use_id") not in finished:
            continue
        parent = ev.data.get("parent_tool_use_id")
        if parent and parent not in finished:
            continue
        data = {k: v for k, v in ev.data.items() if k != "client_event_id"}
        out.append(SessionEvent(id=uuid.uuid4(), session_id=session_id, sequence=len(out) + 1, type=ev.type,
                                data=data, created_at=ev.created_at))
    return out


# ------------------------------------------------------------------ transcript
def _blocks(entry: dict[str, Any]) -> list[dict[str, Any]]:
    content = (entry.get("message") or {}).get("content")
    if isinstance(content, str):
        return [{"type": "text", "text": content}]
    return [b for b in content if isinstance(b, dict)] if isinstance(content, list) else []


def _prompt_text(entry: dict[str, Any]) -> str | None:
    """Text of a prompt the user typed, or None for tool results and Claude Code's own notes."""
    if entry.get("type") != "user" or entry.get("isMeta") or entry.get("isCompactSummary"):
        return None
    blocks = _blocks(entry)
    if any(b.get("type") == "tool_result" for b in blocks):
        return None
    return "\n".join(str(b.get("text") or "") for b in blocks if b.get("type") == "text").strip()


def _is_prompt(text: str, content: str) -> bool:
    if text == content:
        return True
    return text.startswith(f"{content}\n\n{_ATTACHMENT_NOTE}" if content else _ATTACHMENT_NOTE)


def find_cut(entries: list[dict[str, Any]], point: ForkPoint) -> int | None:
    """Index of the last transcript entry to keep, or None when the message is not in there."""
    main = [(i, e) for i, e in enumerate(entries) if isinstance(e.get("uuid"), str) and not e.get("isSidechain")]
    if point.role == "assistant":
        if not point.message_id:
            return None
        # One reply is stored as several entries. Stop at the text, before any tool call after it.
        texts = [i for i, e in main if e.get("type") == "assistant"
                 and (e.get("message") or {}).get("id") == point.message_id
                 and any(b.get("type") == "text" for b in _blocks(e))]
        return texts[point.occurrence] if point.occurrence < len(texts) else None

    prompts = [(i, text) for i, e in main if (text := _prompt_text(e)) is not None]
    if point.text is not None:
        same = [i for i, text in prompts if _is_prompt(text, point.text)]
        return same[point.occurrence] if point.occurrence < len(same) else None
    if not point.reply_id:
        return None
    reply = next((i for i, e in main if e.get("type") == "assistant" and (
        (e.get("message") or {}).get("id") == point.reply_id
        or any(b.get("id") == point.reply_id for b in _blocks(e)))), None)
    if reply is None:
        return None
    return max((i for i, _ in prompts if i < reply), default=None)


def read_entries(path: Path) -> list[dict[str, Any]]:
    entries = []
    with path.open(encoding="utf-8", errors="replace") as fh:
        for line in fh:
            try:
                entry = json.loads(line)
            except ValueError:  # the last line can still be in the middle of a write
                continue
            if isinstance(entry, dict):
                entries.append(entry)
    return entries


async def fork_transcript(path: Path, sdk_session_id: str, cwd: str, point: ForkPoint) -> str | None:
    """Write the cut transcript next to the original and return its new Claude Code session id.

    The SDK's ``fork_session`` only looks in this process's own config directory, while every
    workspace has its own, so the SDK works on a copy in memory and the files are handled here.
    """
    entries = await asyncio.to_thread(read_entries, path)
    cut = find_cut(entries, point)
    if cut is None:
        return None
    key = project_key_for_directory(cwd)
    store = InMemorySessionStore()
    await store.append({"project_key": key, "session_id": sdk_session_id}, entries)  # type: ignore[arg-type]
    forked = (await fork_session_via_store(store, sdk_session_id, cwd, entries[cut]["uuid"])).session_id
    lines = await store.load({"project_key": key, "session_id": forked}) or []
    fd = os.open(path.with_name(f"{forked}.jsonl"), os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as fh:
        fh.writelines(json.dumps(entry, separators=(",", ":")) + "\n" for entry in lines)
    return forked
