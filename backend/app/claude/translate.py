"""Translate Claude Agent SDK messages into the stable Laconic event contract."""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any

from app.claude.events import EventType
from app.security.redaction import redact

MAX_TOOL_RESULT_CHARS = 20_000
FILE_TOOLS = {"Write", "Edit", "MultiEdit", "NotebookEdit"}


def _block_kind(block: Any) -> str:
    return type(block).__name__


def _tool_result_text(content: Any) -> str:
    if content is None:
        return ""
    if isinstance(content, str):
        return content
    parts = []
    for item in content if isinstance(content, list) else [content]:
        if isinstance(item, dict) and item.get("type") == "text":
            parts.append(str(item.get("text", "")))
        elif isinstance(item, dict):
            parts.append(f"[{item.get('type', 'content')}]")
        else:
            parts.append(str(item))
    return "\n".join(parts)


class MessageTranslator:
    """Stateful: remembers tool calls so results can be correlated."""

    def __init__(self, project_dir: Path) -> None:
        self.project_dir = Path(os.path.realpath(project_dir))
        self.tools: dict[str, tuple[str, dict[str, Any]]] = {}
        self.sdk_session_id: str | None = None

    def _rel(self, path: str) -> str | None:
        try:
            p = Path(os.path.realpath(path if os.path.isabs(path) else self.project_dir / path))
            return p.relative_to(self.project_dir).as_posix()
        except (ValueError, OSError):
            return None

    def translate(self, msg: Any) -> list[tuple[str, dict[str, Any]]]:
        kind = type(msg).__name__
        handler = getattr(self, f"_on_{kind}", None)
        return handler(msg) if handler else []

    def _on_SystemMessage(self, msg: Any) -> list[tuple[str, dict[str, Any]]]:
        data = getattr(msg, "data", {}) or {}
        if msg.subtype == "init":
            self.sdk_session_id = data.get("session_id") or self.sdk_session_id
            # Only non-sensitive fields: no cwd, paths, env or server info.
            return [(EventType.SYSTEM, {"subtype": "init", "model": data.get("model"),
                                        "tools": data.get("tools", []),
                                        "permission_mode": data.get("permissionMode")})]
        return [(EventType.SYSTEM, {"subtype": msg.subtype})]

    def _on_StreamEvent(self, msg: Any) -> list[tuple[str, dict[str, Any]]]:
        ev = msg.event or {}
        if ev.get("type") == "content_block_delta":
            delta = ev.get("delta") or {}
            if delta.get("type") == "text_delta":
                return [(EventType.TEXT_DELTA, {"text": delta.get("text", ""), "index": ev.get("index", 0),
                                                "parent_tool_use_id": msg.parent_tool_use_id})]
            if delta.get("type") == "thinking_delta":
                thinking_text = str(delta.get("thinking") or delta.get("text") or "")
                if not thinking_text:
                    return []
                return [(EventType.THINKING_DELTA, {"text": thinking_text, "index": ev.get("index", 0),
                                                    "parent_tool_use_id": msg.parent_tool_use_id})]
        return []

    def _on_AssistantMessage(self, msg: Any) -> list[tuple[str, dict[str, Any]]]:
        if getattr(msg, "session_id", None):
            self.sdk_session_id = msg.session_id
        out: list[tuple[str, dict[str, Any]]] = []
        texts: list[str] = []
        for block in msg.content:
            k = _block_kind(block)
            if k == "TextBlock":
                texts.append(block.text)
            elif k == "ThinkingBlock":
                thinking_text = str(getattr(block, "thinking", "") or getattr(block, "text", "") or "").strip()
                if thinking_text:
                    out.append((EventType.THINKING, {"text": thinking_text}))
            elif k == "ToolUseBlock":
                self.tools[block.id] = (block.name, block.input or {})
                out.append((EventType.TOOL_CALL, {"tool_use_id": block.id, "name": block.name,
                                                  "input": redact(block.input or {}, max_str=8000),
                                                  "parent_tool_use_id": msg.parent_tool_use_id}))
                out.append((EventType.TOOL_STATUS, {"tool_use_id": block.id, "name": block.name, "status": "running"}))
        if texts:
            out.insert(0, (EventType.ASSISTANT_MESSAGE, {
                "content": "".join(texts), "message_id": getattr(msg, "message_id", None),
                "model": msg.model, "parent_tool_use_id": msg.parent_tool_use_id,
            }))
        if getattr(msg, "error", None):
            out.append((EventType.ERROR, {"code": "ASSISTANT_ERROR", "message": str(msg.error)}))
        return out

    def _on_UserMessage(self, msg: Any) -> list[tuple[str, dict[str, Any]]]:
        out: list[tuple[str, dict[str, Any]]] = []
        if isinstance(msg.content, str):
            return out
        for block in msg.content:
            if _block_kind(block) != "ToolResultBlock":
                continue
            name, tool_input = self.tools.pop(block.tool_use_id, ("unknown", {}))
            text = redact(_tool_result_text(block.content), max_str=MAX_TOOL_RESULT_CHARS)
            failed = bool(block.is_error)
            out.append((EventType.TOOL_RESULT, {"tool_use_id": block.tool_use_id, "name": name,
                                                "is_error": failed, "content": text}))
            out.append((EventType.TOOL_STATUS, {"tool_use_id": block.tool_use_id, "name": name,
                                                "status": "failed" if failed else "completed"}))
            if name in FILE_TOOLS and not failed:
                path = tool_input.get("file_path") or tool_input.get("notebook_path")
                rel = self._rel(path) if isinstance(path, str) else None
                if rel:
                    out.append((EventType.FILE_CHANGED, {"path": rel, "tool": name,
                                                         "change": "created" if name == "Write" else "modified"}))
        return out

    def _on_ResultMessage(self, msg: Any) -> list[tuple[str, dict[str, Any]]]:
        self.sdk_session_id = msg.session_id or self.sdk_session_id
        data = {
            "subtype": msg.subtype,
            "is_error": msg.is_error,
            "num_turns": msg.num_turns,
            "duration_ms": msg.duration_ms,
            "stop_reason": msg.stop_reason,
            "result": redact(msg.result or "", max_str=MAX_TOOL_RESULT_CHARS),
            "estimated_cost_usd": msg.total_cost_usd,
            "permission_denials": len(msg.permission_denials or []),
        }
        if msg.is_error and getattr(msg, "errors", None):
            data["errors"] = [redact(e, max_str=1000) for e in msg.errors]
        return [(EventType.SESSION_COMPLETED, data)]
