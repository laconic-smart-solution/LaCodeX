from __future__ import annotations

from fastapi import APIRouter

from app.api.deps import ContainerDep, CtxDep, CurrentUser, DbDep, UserServiceDep
from app.audit.service import record_audit
from app.core.errors import AuthenticationError, NotFoundError, RateLimitedError
from app.schemas.common import ERROR_RESPONSES, Message
from app.schemas.users import DevTokenRequest, TokenOut
from app.security.auth import DevTokenAuthProvider

router = APIRouter(prefix="/auth", tags=["auth"], responses=ERROR_RESPONSES)


@router.post("/dev-token", response_model=TokenOut,
             summary="Issue a development access token (AUTH_MODE=dev only)",
             description="Development-only login. Disabled when AUTH_MODE is not `dev` and refused in production. "
             "In production, identity comes from the company SSO via the Apache reverse proxy.")
async def issue_dev_token(body: DevTokenRequest, container: ContainerDep, users: UserServiceDep, ctx: CtxDep,
                          db: DbDep) -> TokenOut:
    settings = container.settings
    if not (settings.is_dev_auth and settings.dev_auth_allow_token_issue) or settings.environment == "production":
        raise NotFoundError("Not found")
    ip = ctx.ip_address or "unknown"
    if await container.broker.incr_window(f"ratelimit:devtoken:{ip}", 60) > 20:
        raise RateLimitedError("Too many token requests")
    user = await users.get_by_username(body.username)
    if not user or not user.is_active:
        raise AuthenticationError("Unknown or inactive user")
    assert isinstance(container.auth, DevTokenAuthProvider)
    token, exp = container.auth.issue(str(user.id))
    await users.mark_login(user, ctx, "dev")
    return TokenOut(access_token=token, expires_at=exp)


@router.post("/logout", response_model=Message, summary="Record a logout")
async def logout(user: CurrentUser, ctx: CtxDep, db: DbDep) -> Message:
    await record_audit(db, "auth.logout", actor_id=user.id, resource_type="user", resource_id=user.id, context=ctx)
    return Message(message="Logged out. Discard the access token on the client.")
