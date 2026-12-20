from __future__ import annotations

import asyncio
import time

from fastapi import APIRouter, status

from app.api.deps import ContainerDep, CtxDep, CurrentUser, DbDep, UserServiceDep
from app.audit.service import record_audit
from app.core.errors import AuthenticationError, NotFoundError, RateLimitedError, ValidationFailedError
from app.models.enums import ClaudeEligibilityStatus, RoleName
from app.schemas.common import ERROR_RESPONSES, Message
from app.schemas.users import (
    DevTokenRequest,
    RegisterRequest,
    SsoOtpRequest,
    SsoRefreshRequest,
    SsoResendRequest,
    SsoSessionOut,
    TokenOut,
    UserCreate,
)
from app.security.auth import DevTokenAuthProvider
from app.security.authorize_server import AuthorizeAccount, AuthorizeServerClient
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


def _authorize_client(container: ContainerDep) -> AuthorizeServerClient:
    settings = container.settings
    if settings.auth_mode != "sso":
        raise NotFoundError("Not found")
    return AuthorizeServerClient(settings.sso_base_url, settings.sso_application_code)


def _session_out(account: AuthorizeAccount) -> SsoSessionOut:
    if not account.otp_verified:
        if not account.email:
            raise AuthenticationError("The authorize server did not return an email for the verification code.")
        return SsoSessionOut(otp_required=True, email=account.email)
    if not account.access_token:
        raise AuthenticationError("The authorize server did not return an access token.")
    expires_in = account.expires_in or 3600
    return SsoSessionOut(
        otp_required=False,
        email=account.email or None,
        access_token=account.access_token,
        refresh_token=account.refresh_token,
        expires_at=int(time.time()) + expires_in,
    )


@router.post("/sso/login", response_model=SsoSessionOut, summary="Sign in through the Laconic authorize server")
async def sso_login(body: DevTokenRequest, container: ContainerDep, ctx: CtxDep) -> SsoSessionOut:
    client = _authorize_client(container)
    ip = ctx.ip_address or "unknown"
    if await container.broker.incr_window(f"ratelimit:sso-login:{ip}", 60) > 20:
        raise RateLimitedError("Too many sign-in attempts. Wait a minute and try again.")
    if await container.broker.incr_window(f"ratelimit:sso-login:{body.username.lower()}", 60) > 10:
        raise RateLimitedError("Too many sign-in attempts. Wait a minute and try again.")
    account = await client.login(body.username.strip(), body.password.get_secret_value())
    return _session_out(account)


@router.post(
    "/sso/register",
    response_model=SsoSessionOut,
    status_code=status.HTTP_201_CREATED,
    summary="Register through the Laconic authorize server",
)
async def sso_register(
    body: RegisterRequest, container: ContainerDep, users: UserServiceDep, ctx: CtxDep, db: DbDep
) -> SsoSessionOut:
    client = _authorize_client(container)
    ip = ctx.ip_address or "unknown"
    if await container.broker.incr_window(f"ratelimit:sso-register:{ip}", 300) > 10:
        raise RateLimitedError("Too many registration attempts. Wait a few minutes and try again.")
    username = body.username.strip().lower()
    if len(username) < 3:
        raise ValidationFailedError("Username must be at least 3 characters.")
    email = str(body.email).strip()
    names = body.display_name.strip().split(None, 1)
    first_name = names[0]
    last_name = names[1] if len(names) > 1 else "-"
    account = await client.sign_up(
        username=username,
        email=email,
        password=body.password.get_secret_value(),
        first_name=first_name,
        last_name=last_name,
    )
    employee_id = (body.employee_id or username).strip()
    user = await users.register_from_authorize_server(
        employee_id=employee_id,
        username=username,
        email=account.email or email,
        display_name=body.display_name.strip(),
        external_subject=account.user_id,
        ctx=ctx,
    )
    await record_audit(
        db,
        "auth.sso_register",
        actor_id=user.id,
        resource_type="user",
        resource_id=user.id,
        details={"username": user.username, "otp_verified": account.otp_verified},
        context=ctx,
    )
    session = _session_out(account)
    if session.access_token:
        await users.mark_login(user, ctx, "sso")
    return session


@router.post("/sso/verify-otp", response_model=SsoSessionOut, summary="Verify the authorize-server one-time code")
async def sso_verify_otp(body: SsoOtpRequest, container: ContainerDep) -> SsoSessionOut:
    client = _authorize_client(container)
    clean_email = str(body.email).strip()
    clean_otp = body.otp.strip()
    if await container.broker.incr_window(f"ratelimit:sso-otp:{clean_email.lower()}", 300) > 10:
        raise RateLimitedError("Too many verification attempts. Wait a few minutes and try again.")
    account = await client.verify_otp(clean_email, clean_otp)
    return _session_out(account)


@router.post("/sso/refresh", response_model=SsoSessionOut, summary="Renew an authorize-server access token")
async def sso_refresh(body: SsoRefreshRequest, container: ContainerDep, ctx: CtxDep) -> SsoSessionOut:
    client = _authorize_client(container)
    ip = ctx.ip_address or "unknown"
    if await container.broker.incr_window(f"ratelimit:sso-refresh:{ip}", 60) > 30:
        raise RateLimitedError("Too many session renewals. Wait a minute and try again.")
    tokens = await client.refresh(body.refresh_token.strip())
    expires_in = tokens.expires_in or 3600
    return SsoSessionOut(
        otp_required=False,
        access_token=tokens.access_token,
        refresh_token=tokens.refresh_token or body.refresh_token.strip(),
        expires_at=int(time.time()) + expires_in,
    )


@router.post("/sso/resend-otp", response_model=Message, summary="Send another authorize-server verification code")
async def sso_resend_otp(body: SsoResendRequest, container: ContainerDep) -> Message:
    client = _authorize_client(container)
    clean_email = str(body.email).strip()
    if await container.broker.incr_window(f"ratelimit:sso-resend:{clean_email.lower()}", 300) > 5:
        raise RateLimitedError("Too many code requests. Wait a few minutes and try again.")
    message = await client.resend_otp(clean_email)
    return Message(message=message)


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
