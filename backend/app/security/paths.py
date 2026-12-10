"""Workspace-scoped path validation.

All user-supplied paths are *relative* paths inside a sandbox root (a project
directory). This module rejects absolute paths, drive letters, UNC paths,
traversal, NTFS alternate data streams, Windows reserved device names and any
path whose resolved location (after following symlinks/junctions) escapes the
root.
"""

from __future__ import annotations

import os
import re
from pathlib import Path, PurePosixPath, PureWindowsPath

from app.core.errors import PathSecurityError

_WINDOWS_RESERVED = {
    "CON", "PRN", "AUX", "NUL", "CONIN$", "CONOUT$",
    *(f"COM{i}" for i in range(1, 10)), *(f"LPT{i}" for i in range(1, 10)),
}
_INVALID_CHARS = re.compile(r'[<>:"|?*\x00-\x1f]')
MAX_PATH_LENGTH = 1024
MAX_COMPONENT_LENGTH = 255


def _components(user_path: str) -> list[str]:
    if user_path is None:
        raise PathSecurityError("Path is required")
    if len(user_path) > MAX_PATH_LENGTH:
        raise PathSecurityError("Path is too long")
    if "\x00" in user_path:
        raise PathSecurityError("Path contains a NUL byte")
    normalized = user_path.replace("\\", "/")
    if normalized in ("", ".", "/"):
        return []
    win = PureWindowsPath(user_path)
    if win.drive or win.root or PurePosixPath(normalized).is_absolute() or normalized.startswith("//"):
        raise PathSecurityError("Absolute paths are not allowed")
    parts: list[str] = []
    for part in normalized.split("/"):
        if part in ("", "."):
            continue
        if part == "..":
            raise PathSecurityError("Parent directory references are not allowed")
        if len(part) > MAX_COMPONENT_LENGTH:
            raise PathSecurityError("Path component is too long")
        if _INVALID_CHARS.search(part):
            raise PathSecurityError("Path contains characters that are not allowed")
        if part.endswith((" ", ".")):
            raise PathSecurityError("Path components may not end with a space or dot")
        if part.split(".")[0].upper() in _WINDOWS_RESERVED:
            raise PathSecurityError("Path uses a reserved device name")
        parts.append(part)
    return parts


def is_within(path: Path, root: Path) -> bool:
    try:
        path.relative_to(root)
        return True
    except ValueError:
        return False


class SandboxPath:
    """Resolves user paths against a fixed root directory."""

    def __init__(self, root: Path) -> None:
        self.root = Path(os.path.realpath(root))

    def resolve(self, user_path: str, *, must_exist: bool = False) -> Path:
        parts = _components(user_path)
        candidate = self.root.joinpath(*parts)
        # realpath follows symlinks and junctions for every existing component.
        resolved = Path(os.path.realpath(candidate))
        if not is_within(resolved, self.root):
            raise PathSecurityError("Path escapes the workspace")
        # Refuse to operate *through* links even if they currently point inside.
        probe = self.root
        for part in parts:
            probe = probe / part
            if probe.is_symlink() or _is_junction(probe):
                raise PathSecurityError("Symbolic links and junctions are not allowed")
        if must_exist and not resolved.exists():
            raise PathSecurityError("Path does not exist", code="NOT_FOUND")
        return resolved

    def relative(self, absolute: Path) -> str:
        return absolute.relative_to(self.root).as_posix()


def _is_junction(path: Path) -> bool:
    is_junction = getattr(path, "is_junction", None)
    try:
        return bool(is_junction and is_junction())
    except OSError:
        return False
