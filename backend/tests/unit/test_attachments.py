from __future__ import annotations

import pytest
from pydantic import ValidationError

from app.claude.attachments import ATTACHMENT_DIR, prompt_with_attachments, resolve_attachments
from app.core.errors import PathSecurityError, ValidationFailedError
from app.schemas.sessions import MessageCreate
from app.security.paths import SandboxPath


def _upload(root, name: str = "photo.png", data: bytes = b"123") -> str:
    folder = root / ATTACHMENT_DIR / "abc"
    folder.mkdir(parents=True, exist_ok=True)
    (folder / name).write_bytes(data)
    return f"{ATTACHMENT_DIR}/abc/{name}"


def test_uploaded_files_are_described_and_kept_out_of_git(tmp_path):
    path = _upload(tmp_path)
    found = resolve_attachments(SandboxPath(tmp_path), [path])
    assert found == [{"path": path, "name": "photo.png", "size": 3}]
    assert (tmp_path / ".laconic" / ".gitignore").read_text() == "*\n"


@pytest.mark.parametrize("path", ["secret.txt", f"{ATTACHMENT_DIR}/../../secret.txt", ATTACHMENT_DIR])
def test_only_attachments_can_be_attached(tmp_path, path):
    (tmp_path / "secret.txt").write_text("x")
    _upload(tmp_path)
    with pytest.raises((ValidationFailedError, PathSecurityError)):
        resolve_attachments(SandboxPath(tmp_path), [path])


def test_prompt_names_the_files():
    files = [{"path": "a/b.png", "name": "b.png", "size": 3}]
    assert prompt_with_attachments("look", files).startswith("look\n\n")
    assert "a/b.png" in prompt_with_attachments("", files)
    assert prompt_with_attachments("look", []) == "look"


def test_message_needs_text_or_a_file():
    assert MessageCreate(attachments=["x"]).content == ""
    with pytest.raises(ValidationError):
        MessageCreate()
