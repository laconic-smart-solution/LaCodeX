"""Product versions: 01.00.00, then 01.00.01 through 01.00.99, 01.01.00, and so on."""

from __future__ import annotations

import re

_VERSION = re.compile(r"^(\d{2})\.(\d{2})\.(\d{2})$")
START_VERSION = "01.00.00"


def parse_version(value: str) -> tuple[int, int, int]:
    match = _VERSION.fullmatch(value.strip())
    if not match:
        raise ValueError("Version must look like 01.00.00")
    major, minor, patch = (int(part) for part in match.groups())
    if major < 1 or major > 99 or minor > 99 or patch > 99:
        raise ValueError("Version parts must stay within 01-99, 00-99, and 00-99")
    return major, minor, patch


def format_version(major: int, minor: int, patch: int) -> str:
    return f"{major:02d}.{minor:02d}.{patch:02d}"


def next_version(value: str) -> str:
    major, minor, patch = parse_version(value)
    if patch < 99:
        return format_version(major, minor, patch + 1)
    if minor < 99:
        return format_version(major, minor + 1, 0)
    if major < 99:
        return format_version(major + 1, 0, 0)
    raise ValueError("No version remains after 99.99.99")
