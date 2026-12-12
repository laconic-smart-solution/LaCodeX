from __future__ import annotations

import asyncio

from fastapi import APIRouter, status

from app.api.deps import ContainerDep, CtxDep, CurrentUser, DbDep, UserServiceDep
from app.audit.service import record_audit
from app.core.errors import AuthenticationError, NotFoundError, RateLimitedError
from app.models.enums import ClaudeEligibilityStatus, RoleName
from app.schemas.common import ERROR_RESPONSES, Message
from app.schemas.users import DevTokenRequest, RegisterRequest, TokenOut, UserCreate
from app.security.auth import DevTokenAuthProvider
from app.security.passwords import verify_password

router = APIRouter(prefix="/auth", tags=["auth"], responses=ERROR_RESPONSES)


@router.post("/dev-token", response_model=TokenOut,
             summary="Sign in with username and password (AUTH_MODE=dev)",
             description="Returns a bearer token. Disabled when AUTH_MODE is not `dev` and refused in production. "
             "In production, identity comes from the company SSO via the Apache reverse proxy.")
async def issue_dev_token(body: DevTokenRequest, container: ContainerDep, users: UserServiceDep, ctx: CtxDep,
                          db: DbDep) -> TokenOut:
    settings = container.settings
    if not (settings.is_dev_auth and settings.dev_auth_allow_token_issue) or settings.environment == "production":
        raise NotFoundError("Not found")
    ip = ctx.ip_address or "unknown"
    if await container.broker.incr_window(f"ratelimit:devtoken:{ip}", 60) > 20:
        raise RateLimitedError("Too many sign-in attempts. Wait a minute and try again.")
    if await container.broker.incr_window(f"ratelimit:login:{body.username.lower()}", 60) > 10:
        raise RateLimitedError("Too many sign-in attempts. Wait a minute and try again.")
    user = await users.get_by_username(body.username)
    valid = await asyncio.to_thread(verify_password, body.password.get_secret_value(),
                                    user.password_hash if user else None)
    # One message for every failure, so it does not reveal which usernames exist.
    if not (valid and user and user.is_active):
        raise AuthenticationError("Wrong username or password")
    assert isinstance(container.auth, DevTokenAuthProvider)
    token, exp = container.auth.issue(str(user.id))
    await users.mark_login(user, ctx, "dev")
    return TokenOut(access_token=token, expires_at=exp)


@router.post("/register", response_model=TokenOut, status_code=status.HTTP_201_CREATED,
             summary="Self-register a new developer account (awaiting Claude access approval)",
             description="Creates a DEVELOPER account with claude_access_eligible=PENDING so an administrator "
             "must approve Claude access before local Claude Code sessions can be used.")
async def register_developer(
    body: RegisterRequest, container: ContainerDep, users: UserServiceDep, ctx: CtxDep, db: DbDep
) -> TokenOut:
    settings = container.settings
    if not (settings.is_dev_auth and settings.dev_auth_allow_token_issue) or settings.environment == "production":
        raise NotFoundError("Not found")
    ip = ctx.ip_address or "unknown"
    if await container.broker.incr_window(f"ratelimit:register:{ip}", 300) > 10:
        raise RateLimitedError("Too many registration attempts. Wait a few minutes and try again.")

    clean_username = body.username.strip().lower()
    employee_id = (body.employee_id or clean_username).strip()
    user = await users.create(
        UserCreate(
            employee_id=employee_id,
            username=clean_username,
            email=body.email,
            display_name=body.display_name.strip(),
            roles=[RoleName.DEVELOPER],
            claude_access_eligible=ClaudeEligibilityStatus.PENDING,
            claude_eligibility_note="Self-registered; awaiting admin approval",
        ),
        actor_id=None,
        ctx=ctx,
    )
    await users.set_password(user, body.password.get_secret_value(), actor_id=user.id, ctx=ctx)
    await record_audit(
        db,
        "auth.register",
        actor_id=user.id,
        resource_type="user",
        resource_id=user.id,
        details={"username": user.username, "role": RoleName.DEVELOPER.value, "claude_access_eligible": "PENDING"},
        context=ctx,
    )
    assert isinstance(container.auth, DevTokenAuthProvider)
    token, exp = container.auth.issue(str(user.id))
    await users.mark_login(user, ctx, "register")
    return TokenOut(access_token=token, expires_at=exp)


@router.post("/logout", response_model=Message, summary="Record a logout")
async def logout(user: CurrentUser, ctx: CtxDep, db: DbDep, container: ContainerDep) -> Message:
    from app.devices.service import DeviceService

    revoked = await DeviceService(db, container.settings).revoke_all_for_user(user.id)
    await record_audit(
        db,
        "auth.logout",
        actor_id=user.id,
        resource_type="user",
        resource_id=user.id,
        details={"revoked_device_tokens": revoked},
        context=ctx,
    )
    return Message(message="Logged out. Discard the access token on the client.")
