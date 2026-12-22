from decimal import Decimal

from claude_agent_sdk import (
    AssistantMessage,
    ResultMessage,
    StreamEvent,
    SystemMessage,
    TextBlock,
    ToolResultBlock,
    ToolUseBlock,
    UserMessage,
)

from app.claude.translate import MessageTranslator
from app.usage.service import records_from_result


def test_translation_flow(tmp_path):
    t = MessageTranslator(tmp_path)
    init = t.translate(SystemMessage("init", {"session_id": "s1", "model": "m", "tools": ["Read"], "cwd": "C:/secret",
                                             "apiKeySource": "env"}))
    assert init == [("system", {"subtype": "init", "model": "m", "tools": ["Read"], "permission_mode": None})]
    assert t.sdk_session_id == "s1"

    delta = t.translate(StreamEvent("u", "s1", {"type": "content_block_delta", "index": 0,
                                               "delta": {"type": "text_delta", "text": "Hi"}}))
    assert delta[0][0] == "text_delta" and delta[0][1]["text"] == "Hi"
    thinking = t.translate(StreamEvent("u", "s1", {"type": "content_block_delta", "index": 0,
                                                   "delta": {"type": "thinking_delta", "thinking": "Check the channel."}}))
    assert thinking[0][0] == "thinking_delta" and thinking[0][1]["text"] == "Check the channel."

    events = t.translate(AssistantMessage([TextBlock("Let me write."), ToolUseBlock(
        "tu1", "Write", {"file_path": str(tmp_path / "src" / "x.py"), "content": "token=sk-ant-api03-SECRETSECRETSECRET"})],
        "m", message_id="msg1"))
    kinds = [e[0] for e in events]
    assert kinds == ["assistant_message", "tool_call", "tool_status"]
    assert "sk-ant-api03" not in str(events[1][1])  # tool inputs are redacted

    results = t.translate(UserMessage([ToolResultBlock("tu1", [{"type": "text", "text": "ok"}], is_error=False)]))
    kinds = [e[0] for e in results]
    assert kinds == ["tool_result", "tool_status", "file_changed"]
    assert results[2][1] == {"path": "src/x.py", "tool": "Write", "change": "created"}

    done = t.translate(ResultMessage("success", 1, 1, False, 2, "s1", total_cost_usd=0.5, result="fin"))
    assert done[0][0] == "session_completed" and done[0][1]["num_turns"] == 2


def test_file_changed_outside_project_not_reported(tmp_path):
    t = MessageTranslator(tmp_path / "p")
    t.translate(AssistantMessage([ToolUseBlock("a", "Edit", {"file_path": str(tmp_path / "elsewhere.py")})], "m"))
    out = t.translate(UserMessage([ToolResultBlock("a", "ok")]))
    assert "file_changed" not in [k for k, _ in out]


def test_usage_rows_from_model_usage():
    r = ResultMessage("success", 1, 1, False, 1, "s", total_cost_usd=0.03, model_usage={
        "claude-sonnet-5-5": {"inputTokens": 10, "outputTokens": 5, "cacheReadInputTokens": 3,
                              "cacheCreationInputTokens": 2, "costUSD": 0.02},
        "claude-haiku-5-5": {"inputTokens": 1, "outputTokens": 1, "costUSD": 0.01},
    })
    rows = records_from_result(r)
    assert len(rows) == 2
    sonnet = next(x for x in rows if x["model"] == "claude-sonnet-5-5")
    assert sonnet["cache_read_tokens"] == 3 and sonnet["estimated_cost_usd"] == Decimal("0.02")
    assert sum(x["estimated_cost_usd"] for x in rows) == Decimal("0.03")


def test_usage_rows_fallback_to_usage_field():
    r = ResultMessage("success", 1, 1, False, 1, "s", total_cost_usd=0.5,
                      usage={"input_tokens": 7, "output_tokens": 3, "cache_read_input_tokens": 1})
    rows = records_from_result(r)
    assert rows[0]["input_tokens"] == 7 and rows[0]["cache_read_tokens"] == 1
    assert rows[0]["estimated_cost_usd"] == Decimal("0.5")
