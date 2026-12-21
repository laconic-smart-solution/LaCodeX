from pathlib import Path
from types import SimpleNamespace

from app.claude.runner import PLATFORM_PROMPT_FILE, build_system_prompt_append
from app.core.config import BACKEND_DIR, REPO_ROOT


def test_platform_prompt_is_a_general_assistant():
    text = PLATFORM_PROMPT_FILE.read_text(encoding="utf-8")
    assert PLATFORM_PROMPT_FILE == REPO_ROOT / "agent-runtime" / "claude" / "system-prompt.md"
    assert "general assistant" in text
    assert "Do not turn a request into a coding project" in text
    assert "claude_code" not in text
    assert "You are Claude Code" not in text


def test_session_prompt_includes_project_instructions(tmp_path: Path):
    project = SimpleNamespace(instructions="Prefer short answers.")
    (tmp_path / "CLAUDE.md").write_text("Use tabs", encoding="utf-8")
    prompt = build_system_prompt_append(project, tmp_path)
    assert "general assistant" in prompt
    assert "Prefer short answers." in prompt
    assert "Use tabs" in prompt


def test_server_sessions_use_the_custom_prompt():
    source = (BACKEND_DIR / "app" / "claude" / "client.py").read_text(encoding="utf-8")
    assert '"type": "custom"' in source
    assert '"snapshot": False' in source
    assert "claude_code" not in source
