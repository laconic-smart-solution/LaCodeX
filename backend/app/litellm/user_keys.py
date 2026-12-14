"""Each user's real Claude (Anthropic) API key.

An admin sets it. It is stored encrypted in the secret store, never in PostgreSQL, never
returned to a client and never given to Claude Code. The LiteLLM hook
(``litellm/laconic_byok.py``) reads the same file per request and sends it to Anthropic,
so the namespace and file name below must stay in step with it.
"""

from __future__ import annotations

import uuid

from app.core.errors import ServiceUnavailableError
from app.security.secrets import SecretStore

NAMESPACE = "anthropic"
MISSING_KEY_MESSAGE = (
    "No Claude API key is set for this account. An admin must set it in Users, then try again."
)


def _name(user_id: uuid.UUID) -> str:
    return f"user-{user_id}"


def save_user_key(secrets: SecretStore, user_id: uuid.UUID, key: str) -> None:
    secrets.put(NAMESPACE, _name(user_id), key)


def read_user_key(secrets: SecretStore, user_id: uuid.UUID) -> str | None:
    try:
        return secrets.get(SecretStore.make_ref(NAMESPACE, _name(user_id)))
    except ServiceUnavailableError:  # none saved, or saved with another encryption key
        return None


def delete_user_key(secrets: SecretStore, user_id: uuid.UUID) -> None:
    secrets.delete(SecretStore.make_ref(NAMESPACE, _name(user_id)))
