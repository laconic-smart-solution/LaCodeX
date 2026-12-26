"""The live task list Claude keeps in the chat while it works.

The tool stores nothing: each call carries the whole list, and the chat draws the
latest one from the recorded tool call. ``desktop/src/local/taskList.ts`` offers the
same tool to chats that run on the developer's computer; keep the two in step.
"""

from __future__ import annotations

import logging
from typing import Any

log = logging.getLogger(__name__)

SERVER_NAME = "vai_tasks"
TOOL_NAME = f"mcp__{SERVER_NAME}__update_plan"

DESCRIPTION = (
    "Show the person a live task list in the chat while you work. Use it for any request that takes two or more "
    "steps, such as changing files, running several commands, or research. Skip it for a simple question or a "
    "single action. Call it first, in the same message as your first other tool call. Call it again whenever a "
    "step finishes, in the same message as the next tool call, so it costs no extra turn. Send the whole list "
    "every time. Keep exactly one step in_progress while you work, and mark every finished step completed before "
    "your final answer. Write in the person's language. Do not repeat the list in your reply."
)
SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "intro": {"type": "string", "description": "One short sentence telling the person what you are about to do."},
        "steps": {
            "type": "array",
            "minItems": 1,
            "maxItems": 12,
            "description": "The whole list, in order.",
            "items": {
                "type": "object",
                "properties": {
                    "title": {"type": "string", "description": "Short phrase, at most about 7 words."},
                    "status": {"type": "string", "enum": ["pending", "in_progress", "completed"]},
                },
                "required": ["title", "status"],
            },
        },
    },
    "required": ["intro", "steps"],
}


async def update_plan(_args: dict[str, Any]) -> dict[str, Any]:
    return {"content": [{"type": "text", "text": "The task list is on screen."}]}


def task_list_server() -> dict[str, Any]:
    try:
        from claude_agent_sdk import create_sdk_mcp_server, tool

        server = create_sdk_mcp_server(SERVER_NAME, tools=[tool("update_plan", DESCRIPTION, SCHEMA)(update_plan)])
    except Exception:  # an SDK mismatch must not stop the chat itself
        log.exception("task list tool unavailable")
        return {}
    # Offer it to the model directly; otherwise Claude Code hides it behind tool search.
    return {SERVER_NAME: {**server, "alwaysLoad": True}}
