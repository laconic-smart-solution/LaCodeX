"""Laconic API keys (``lcn_…``) that external tools send to the LLM proxy.

Only the SHA-256 hex digest is stored. The raw key is returned once, to the admin
who generated it. It is not a Claude key and is never sent to Anthropic.
"""

from __future__ import annotations

import hashlib
import secrets

PREFIX = "lcn_"
_DISPLAY_PREFIX_LEN = 12  # "lcn_" plus 8 characters, e.g. lcn_ab12cd


def hash_lcn_key(raw_key: str) -> str:
    return hashlib.sha256(raw_key.encode("utf-8")).hexdigest()


def generate_lcn_key() -> tuple[str, str, str]:
    """Return ``(raw_key, sha256_hex, display_prefix)``. The raw key is never stored."""
    raw = f"{PREFIX}{secrets.token_urlsafe(32)}"
    return raw, hash_lcn_key(raw), raw[:_DISPLAY_PREFIX_LEN]
