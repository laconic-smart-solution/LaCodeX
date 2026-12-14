from __future__ import annotations

import asyncio
import uuid
from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy import select

from app.api.deps import ContainerDep, CtxDep, CurrentUser, DbDep, UserServiceDep, require
from app.audit.service import record_audit
from app.core.errors import PermissionDeniedError, RateLimitedError, ValidationFailedError
from app.litellm.user_keys import delete_user_key, save_user_key
from app.models import Department, User
from app.models.enums import Permission
from app.schemas.common import ERROR_RESPONSES, Page
from app.schemas.users import (
    AnthropicKeyIn,
    AnthropicKeyOut,
    DepartmentCreate,
    DepartmentOut,
    LcnKeyOut,
    MeOut,
    PasswordChange,
    PasswordReset,
    ProfileUpdate,
    UserCreate,
    UserOut,
    UserUpdate,
)
from app.security.lcn_keys import generate_lcn_key
from app.security.passwords import verify_password

router = APIRouter(tags=["users"], responses=ERROR_RESPONSES)


def me_out(user: User) -> MeOut:
    data = UserOut.model_validate(user).model_dump()
    return MeOut(**data, permissions=sorted(user.permissions))


@router.get("/users/me", response_model=MeOut, response_model_by_alias=True, summary="Current user")
async def get_me(user: CurrentUser) -> MeOut:
    return me_out(user)


@router.patch("/users/me", response_model=MeOut, response_model_by_alias=True, summary="Update own profile")
async def update_me(body: ProfileUpdate, user: CurrentUser, db: DbDep, ctx: CtxDep) -> MeOut:
    changes = body.model_dump(exclude_unset=True)
    for key, value in changes.items():
        setattr(user, key, value)
    await record_audit(db, "user.profile_update", actor_id=user.id, resource_type="user", resource_id=user.id,
                       details={"fields": sorted(changes)}, context=ctx)
    await db.flush()
    await db.refresh(user)
    return me_out(user)


@router.post("/users/me/password", status_code=status.HTTP_204_NO_CONTENT, summary="Change own password")
async def change_password(body: PasswordChange, user: CurrentUser, users: UserServiceDep, container: ContainerDep,
                          ctx: CtxDep) -> None:
    if await container.broker.incr_window(f"ratelimit:password:{user.id}", 60) > 10:
        raise RateLimitedError("Too many attempts. Wait a minute and try again.")
    current, new = body.current_password.get_secret_value(), body.new_password.get_secret_value()
    if not await asyncio.to_thread(verify_password, current, user.password_hash):
        raise ValidationFailedError("Current password is wrong")
    if new == current:
        raise ValidationFailedError("The new password must be different")
    await users.set_password(user, new, actor_id=user.id, ctx=ctx)


def _assign_lcn_key(target: User) -> LcnKeyOut:
    raw, digest, prefix = generate_lcn_key()
    target.lcn_key_hash = digest
    target.lcn_key_prefix = prefix
    target.lcn_key_created_at = datetime.now(UTC)
    target.lcn_key_last_used_at = None
    return LcnKeyOut(api_key=raw, prefix=prefix)


@router.post("/users/me/lcn-key", response_model=LcnKeyOut, summary="Generate my Laconic API key (returned once)")
async def generate_my_lcn_key(user: CurrentUser, container: ContainerDep, db: DbDep, ctx: CtxDep) -> LcnKeyOut:
    if await container.broker.incr_window(f"ratelimit:lcn:{user.id}", 60) > 10:
        raise RateLimitedError("Too many attempts. Wait a minute and try again.")
    issued = _assign_lcn_key(user)
    await record_audit(db, "user.lcn_key_generated", actor_id=user.id, resource_type="user", resource_id=user.id,
                       details={"prefix": issued.prefix}, context=ctx)
    await db.flush()
    return issued


def _validate_claude_key(raw: str) -> str:
    key = raw.strip()
    if not key.startswith("sk-ant-") or len(key) < 20 or any(c.isspace() for c in key):
        raise ValidationFailedError("That does not look like a Claude API key (it should start with sk-ant-)")
    return key


def _guard_key_target(actor: User, target: User) -> None:
    # Otherwise an admin could replace a super admin's Claude or Laconic key.
    if "SUPER_ADMIN" in target.role_names and Permission.ROLES_ASSIGN.value not in actor.permissions:
        raise PermissionDeniedError("Not allowed to manage this user's keys")


@router.put("/users/{user_id}/claude-key", response_model=AnthropicKeyOut,
            summary="Set a user's real Claude API key")
async def put_claude_key(user_id: uuid.UUID, body: AnthropicKeyIn, users: UserServiceDep, container: ContainerDep,
                         db: DbDep, ctx: CtxDep,
                         actor: Annotated[User, Depends(require(Permission.USERS_WRITE))]) -> AnthropicKeyOut:
    target = await users.get(user_id)
    _guard_key_target(actor, target)
    key = _validate_claude_key(body.api_key.get_secret_value())
    save_user_key(container.secrets, target.id, key)
    target.claude_key_hint = key[-4:]
    await record_audit(db, "user.anthropic_key_set", actor_id=actor.id, resource_type="user", resource_id=target.id,
                       context=ctx)
    await db.flush()
    return AnthropicKeyOut(configured=True, hint=target.claude_key_hint)


@router.delete("/users/{user_id}/claude-key", response_model=AnthropicKeyOut,
               summary="Remove a user's real Claude API key")
async def delete_claude_key(user_id: uuid.UUID, users: UserServiceDep, container: ContainerDep, db: DbDep, ctx: CtxDep,
                            actor: Annotated[User, Depends(require(Permission.USERS_WRITE))]) -> AnthropicKeyOut:
    target = await users.get(user_id)
    _guard_key_target(actor, target)
    delete_user_key(container.secrets, target.id)
    target.claude_key_hint = None
    await record_audit(db, "user.anthropic_key_removed", actor_id=actor.id, resource_type="user",
                       resource_id=target.id, context=ctx)
    await db.flush()
    return AnthropicKeyOut(configured=False, hint=None)


@router.post("/users/{user_id}/lcn-key", response_model=LcnKeyOut,
             summary="Generate a user's Laconic API key (returned once)")
async def generate_user_lcn_key(user_id: uuid.UUID, users: UserServiceDep, db: DbDep, ctx: CtxDep,
                                actor: Annotated[User, Depends(require(Permission.USERS_WRITE))]) -> LcnKeyOut:
    target = await users.get(user_id)
    _guard_key_target(actor, target)
    issued = _assign_lcn_key(target)
    await record_audit(db, "user.lcn_key_generated", actor_id=actor.id, resource_type="user", resource_id=target.id,
                       details={"prefix": issued.prefix}, context=ctx)
    await db.flush()
    return issued


@router.put("/users/{user_id}/password", status_code=status.HTTP_204_NO_CONTENT,
            summary="Set another user's password")
async def reset_password(user_id: uuid.UUID, body: PasswordReset, users: UserServiceDep, ctx: CtxDep,
                         actor: Annotated[User, Depends(require(Permission.USERS_WRITE))]) -> None:
    target = await users.get(user_id)
    # Otherwise an admin could take over a super admin by choosing their password.
    if "SUPER_ADMIN" in target.role_names and Permission.ROLES_ASSIGN.value not in actor.permissions:
        raise PermissionDeniedError("Not allowed to set this user's password")
    await users.set_password(target, body.password.get_secret_value(), actor_id=actor.id, ctx=ctx)


@router.get("/users", response_model=Page[UserOut], response_model_by_alias=True, summary="List users")
async def list_users(
    users: UserServiceDep,
    _: Annotated[User, Depends(require(Permission.USERS_READ))],
    search: str | None = Query(default=None, max_length=100),
    department: str | None = None,
    active: bool | None = None,
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
) -> Page[UserOut]:
    rows, total = await users.list(search=search, department=department, active=active, limit=limit, offset=offset)
    return Page(items=[UserOut.model_validate(u) for u in rows], total=total, limit=limit, offset=offset)


@router.get("/users/{user_id}", response_model=UserOut, response_model_by_alias=True, summary="User details")
async def get_user(user_id: uuid.UUID, users: UserServiceDep, me: CurrentUser) -> UserOut:
    if user_id != me.id and Permission.USERS_READ.value not in me.permissions:
        from app.core.errors import NotFoundError

        raise NotFoundError("User not found")
    return UserOut.model_validate(await users.get(user_id))


@router.post("/users", response_model=UserOut, response_model_by_alias=True, status_code=status.HTTP_201_CREATED,
             summary="Create a user (also provisions their personal workspace)")
async def create_user(body: UserCreate, users: UserServiceDep, ctx: CtxDep,
                      actor: Annotated[User, Depends(require(Permission.USERS_WRITE))]) -> UserOut:
    if any(r.value in ("SUPER_ADMIN",) for r in body.roles) and Permission.ROLES_ASSIGN.value not in actor.permissions:
        from app.core.errors import PermissionDeniedError

        raise PermissionDeniedError("Not allowed to assign this role")
    return UserOut.model_validate(await users.create(body, actor_id=actor.id, ctx=ctx))


@router.patch("/users/{user_id}", response_model=UserOut, response_model_by_alias=True,
              summary="Update a user (profile, department, roles, activation, budget)")
async def update_user(user_id: uuid.UUID, body: UserUpdate, users: UserServiceDep, ctx: CtxDep,
                      actor: Annotated[User, Depends(require(Permission.USERS_WRITE))]) -> UserOut:
    if body.roles is not None and Permission.ROLES_ASSIGN.value not in actor.permissions:
        from app.core.errors import PermissionDeniedError

        raise PermissionDeniedError("Not allowed to change roles")
    return UserOut.model_validate(await users.update(user_id, body, actor_id=actor.id, ctx=ctx))


@router.get("/departments", response_model=list[DepartmentOut], tags=["departments"], summary="List departments")
async def list_departments(db: DbDep, _: CurrentUser) -> list[DepartmentOut]:
    rows = (await db.scalars(select(Department).order_by(Department.code))).all()
    return [DepartmentOut.model_validate(d) for d in rows]


@router.post("/departments", response_model=DepartmentOut, status_code=201, tags=["departments"],
             summary="Create a department")
async def create_department(body: DepartmentCreate, users: UserServiceDep,
                            actor: Annotated[User, Depends(require(Permission.USERS_WRITE))]) -> DepartmentOut:
    return DepartmentOut.model_validate(await users.create_department(body, actor.id))
