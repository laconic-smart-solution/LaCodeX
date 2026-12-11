"""Redaction helpers so credentials never reach logs, audit records or clients."""

from __future__ import annotations

import re
from typing import Any

_SENSITIVE_KEY = re.compile(r"(pass(word)?|secret|token|api[_-]?key|authorization|cookie|credential|private[_-]?key)", re.I)
_SENSITIVE_VALUE = [
    re.compile(r"lac_dev_[A-Za-z0-9_\-]{16,}"),
    re.compile(r"sk-ant-[A-Za-z0-9_\-]{10,}"),
    re.compile(r"sk-[A-Za-z0-9_\-]{16,}"),
    re.compile(r"gh[pousr]_[A-Za-z0-9]{20,}"),
    re.compile(r"github_pat_[A-Za-z0-9_]{20,}"),
    re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----"),
    re.compile(r"(?i)bearer\s+[A-Za-z0-9._\-]{16,}"),
]
REDACTED = "[REDACTED]"


def redact_text(value: str) -> str:
    for pattern in _SENSITIVE_VALUE:
        value = pattern.sub(REDACTED, value)
    return value


def redact(value: Any, *, max_str: int = 4000, _depth: int = 0) -> Any:
    if _depth > 8:
        return "[TRUNCATED]"
    if isinstance(value, dict):
        return {
            k: (REDACTED if isinstance(k, str) and _SENSITIVE_KEY.search(k) else redact(v, max_str=max_str, _depth=_depth + 1))
            for k, v in value.items()
        }
    if isinstance(value, (list, tuple)):
        return [redact(v, max_str=max_str, _depth=_depth + 1) for v in value[:200]]
    if isinstance(value, str):
        value = redact_text(value)
        return value if len(value) <= max_str else value[:max_str] + f"...[{len(value) - max_str} chars truncated]"
    return value
