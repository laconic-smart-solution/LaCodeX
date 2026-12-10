"""A minimal stand-in for the Anthropic Messages API (used only by e2e tests).

It lets the *real* Claude Code CLI run through the *real* LiteLLM gateway
without an Anthropic key. Behaviour:

* last user turn contains a ``tool_result`` -> reply "FAKE_DONE: tool finished."
* last user text contains ``CREATE_FILE <abs-path>`` -> reply with a Write tool_use
* otherwise -> reply "FAKE_REPLY: hello from the fake model."

Every request is recorded in ``REQUESTS`` (path, model, auth header kind).
"""

from __future__ import annotations

import json
import re
import uuid
from typing import Any

from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import JSONResponse, StreamingResponse
from starlette.routing import Route

REQUESTS: list[dict[str, Any]] = []


def _last_user_content(body: dict[str, Any]) -> list[dict[str, Any]]:
    for msg in reversed(body.get("messages", [])):
        if msg.get("role") == "user":
            content = msg.get("content")
            return [{"type": "text", "text": content}] if isinstance(content, str) else content
    return []


def _plan(body: dict[str, Any]) -> list[dict[str, Any]]:
    content = _last_user_content(body)
    if any(block.get("type") == "tool_result" for block in content):
        return [{"type": "text", "text": "FAKE_DONE: tool finished."}]
    text = " ".join(b.get("text", "") for b in content if b.get("type") == "text")
    m = re.search(r"CREATE_FILE (\S+)", text)
    if m and body.get("tools"):
        return [
            {"type": "text", "text": "Creating the file."},
            {"type": "tool_use", "id": f"toolu_{uuid.uuid4().hex[:20]}", "name": "Write",
             "input": {"file_path": m.group(1), "content": "created by e2e\n"}},
        ]
    return [{"type": "text", "text": "FAKE_REPLY: hello from the fake model."}]


def _usage() -> dict[str, int]:
    return {"input_tokens": 42, "output_tokens": 7, "cache_read_input_tokens": 0, "cache_creation_input_tokens": 0}


def _sse(event: str, data: dict[str, Any]) -> bytes:
    return f"event: {event}\ndata: {json.dumps(data)}\n\n".encode()


async def messages(request: Request):
    body = await request.json()
    auth = request.headers.get("x-api-key") or request.headers.get("authorization") or ""
    REQUESTS.append({"path": request.url.path, "model": body.get("model"), "stream": body.get("stream", False),
                     "auth": "present" if auth else "missing", "auth_value": auth})
    blocks = _plan(body)
    stop_reason = "tool_use" if any(b["type"] == "tool_use" for b in blocks) else "end_turn"
    msg_id = f"msg_{uuid.uuid4().hex[:20]}"
    model = body.get("model", "claude-sonnet-5-5")
    if not body.get("stream"):
        return JSONResponse({"id": msg_id, "type": "message", "role": "assistant", "model": model, "content": blocks,
                             "stop_reason": stop_reason, "stop_sequence": None, "usage": _usage()})

    async def stream():
        yield _sse("message_start", {"type": "message_start", "message": {
            "id": msg_id, "type": "message", "role": "assistant", "model": model, "content": [],
            "stop_reason": None, "stop_sequence": None, "usage": {**_usage(), "output_tokens": 1}}})
        for i, block in enumerate(blocks):
            if block["type"] == "text":
                yield _sse("content_block_start", {"type": "content_block_start", "index": i,
                                                   "content_block": {"type": "text", "text": ""}})
                words = block["text"].split(" ")
                for j, word in enumerate(words):
                    piece = word if j == 0 else " " + word
                    yield _sse("content_block_delta", {"type": "content_block_delta", "index": i,
                                                       "delta": {"type": "text_delta", "text": piece}})
            else:
                yield _sse("content_block_start", {"type": "content_block_start", "index": i, "content_block": {
                    "type": "tool_use", "id": block["id"], "name": block["name"], "input": {}}})
                yield _sse("content_block_delta", {"type": "content_block_delta", "index": i, "delta": {
                    "type": "input_json_delta", "partial_json": json.dumps(block["input"])}})
            yield _sse("content_block_stop", {"type": "content_block_stop", "index": i})
        yield _sse("message_delta", {"type": "message_delta", "delta": {"stop_reason": stop_reason,
                                                                         "stop_sequence": None},
                                     "usage": {"output_tokens": 7}})
        yield _sse("message_stop", {"type": "message_stop"})

    return StreamingResponse(stream(), media_type="text/event-stream")


async def count_tokens(request: Request):
    REQUESTS.append({"path": request.url.path})
    return JSONResponse({"input_tokens": 42})


async def models(request: Request):
    return JSONResponse({"data": [{"id": "claude-sonnet-5-5", "type": "model"}], "has_more": False})


app = Starlette(routes=[
    Route("/v1/messages", messages, methods=["POST"]),
    Route("/v1/messages/count_tokens", count_tokens, methods=["POST"]),
    Route("/v1/models", models, methods=["GET"]),
])
