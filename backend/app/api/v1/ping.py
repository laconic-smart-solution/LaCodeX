"""Connectivity check authenticated with a Laconic API key (lcn_…)."""

from __future__ import annotations

from datetime import UTC, datetime

from fastapi import APIRouter, Request
from sqlalchemy import select

from app.api.deps import DbDep
from app.core.errors import AuthenticationError
from app.models import User
from app.schemas.common import ERROR_RESPONSES, Message
from app.security.lcn_keys import PREFIX, hash_lcn_key

router = APIRouter(tags=["ping"], responses=ERROR_RESPONSES)


def lcn_key_from_request(request: Request) -> str:
    """Read an LCN key from Authorization: Bearer or x-api-key. Other credentials are rejected."""
    auth = request.headers.get("authorization")
    if auth and auth.lower().startswith("bearer "):
        token = auth[7:].strip()
    else:
        token = (request.headers.get("x-api-key") or "").strip()
    if not token:
        raise AuthenticationError("Missing API key")
    if not token.startswith(PREFIX):
        raise AuthenticationError("Invalid API key")
    return token


@router.get("/ping", response_model=Message, summary="Ping")
async def ping(request: Request, db: DbDep) -> Message:
    raw = lcn_key_from_request(request)
    user = await db.scalar(select(User).where(User.lcn_key_hash == hash_lcn_key(raw)))
    if user is None:
        raise AuthenticationError("Invalid API key")
    if not user.is_active:
        raise AuthenticationError("User account is deactivated")
    user.lcn_key_last_used_at = datetime.now(UTC)
    await db.flush()
    return Message(message="Pong")
