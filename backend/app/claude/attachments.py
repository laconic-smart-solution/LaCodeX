"""Files the user attaches to a chat message.

They are uploaded into the project (``POST /files/upload``) under ``ATTACHMENT_DIR``;
the prompt then names them and Claude Code opens them with its Read tool.
"""

from __future__ import annotations

from typing import Any

from app.core.errors import ValidationFailedError
from app.security.paths import SandboxPath

ATTACHMENT_DIR = ".laconic/attachments"
MAX_ATTACHMENTS = 10


def resolve_attachments(sb: SandboxPath, paths: list[str]) -> list[dict[str, Any]]:
    """Check that every path is an uploaded attachment of this project and describe it."""
    if not paths:
        return []
    root = sb.resolve(ATTACHMENT_DIR)
    found: list[dict[str, Any]] = []
    for path in paths:
        file = sb.resolve(path, must_exist=True)
        if not file.is_relative_to(root) or not file.is_file():
            raise ValidationFailedError("Not an attachment of this project")
        found.append({"path": sb.relative(file), "name": file.name, "size": file.stat().st_size})
    # Keep attachments out of the project's Git history.
    ignore = sb.resolve(".laconic/.gitignore")
    if not ignore.exists():
        ignore.write_text("*\n", encoding="utf-8")
    return found


def prompt_with_attachments(content: str, attachments: list[dict[str, Any]]) -> str:
    """The prompt Claude receives: the user's text plus where the attached files are."""
    if not attachments:
        return content
    listed = "\n".join(f"- {a['path']} ({a['size']} bytes)" for a in attachments)
    note = ("The user attached these files. They are saved in the project folder; "
            f"open them with the Read tool before answering:\n{listed}")
    return f"{content}\n\n{note}" if content.strip() else note
