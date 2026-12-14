"""LiteLLM hook: call Anthropic with the user's real Claude API key.

An admin stores each user's key as an encrypted file (see
``backend/app/security/secrets.py``). Only this gateway process decrypts it, per
request, for the user who owns the LiteLLM virtual key. Claude Code and the LCN
key never see it, and there is no shared fallback key.
"""

from __future__ import annotations

import os
import re
from pathlib import Path

from cryptography.fernet import Fernet, InvalidToken
from fastapi import HTTPException
from litellm.integrations.custom_logger import CustomLogger
from litellm.llms.anthropic.count_tokens.token_counter import AnthropicTokenCounter

_USER_ID = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
_NO_KEY = "No Claude API key is set for this account. An admin must set it in Users, then try again."


def _user_key(user_id: str | None) -> str:
    root = os.environ.get("SECRETS_DIR")
    fernet_key = os.environ.get("SECRETS_ENCRYPTION_KEY")
    if not root or not fernet_key:
        raise HTTPException(status_code=500, detail={"error": "Gateway secret store is not configured"})
    if not user_id or not _USER_ID.match(user_id):
        raise HTTPException(status_code=400, detail={"error": _NO_KEY})
    try:
        blob = (Path(root) / "anthropic" / f"user-{user_id}.secret").read_bytes()
        return Fernet(fernet_key.encode()).decrypt(blob).decode()
    except (OSError, InvalidToken, ValueError):
        raise HTTPException(status_code=400, detail={"error": _NO_KEY}) from None


class UserAnthropicKey(CustomLogger):
    async def async_pre_call_hook(self, user_api_key_dict, cache, data, call_type):
        # Overwrite whatever the client sent: the key comes from the account, never the request.
        data["api_key"] = _user_key(getattr(user_api_key_dict, "user_id", None))
        # When routing Anthropic calls through external-proxy, attach the shared app key if configured.
        proxy_key = os.environ.get("PROXY_KEY_LACODEX", "").strip()
        if proxy_key:
            extra_headers = dict(data.get("extra_headers") or {})
            extra_headers["X-Proxy-Key"] = proxy_key
            data["extra_headers"] = extra_headers
        return data


handler = UserAnthropicKey()


# /v1/messages/count_tokens never runs the hook above, so it has no user key to call Anthropic
# with and would answer 401. Make LiteLLM estimate the count locally instead.
AnthropicTokenCounter.should_use_token_counting_api = lambda self, custom_llm_provider=None: False
