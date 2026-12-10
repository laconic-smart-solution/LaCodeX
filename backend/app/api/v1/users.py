from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy import select

from app.api.deps import CtxDep, CurrentUser, DbDep, UserServiceDep, require
from app.models import Department, User
from app.models.enums import Permission
from app.schemas.common import ERROR_RESPONSES, Page
from app.schemas.users import (
    DepartmentCreate,
    DepartmentOut,
    MeOut,
    ProfileUpdate,
    UserCreate,
    UserOut,
    UserUpdate,
)

router = APIRouter(tags=["users"], responses=ERROR_RESPONSES)


def me_out(user: User) -> MeOut:
    data = UserOut.model_validate(user).model_dump()
    return MeOut(**data, permissions=sorted(user.permissions))


@router.get("/users/me", response_model=MeOut, response_model_by_alias=True, summary="Current user")
async def get_me(user: CurrentUser) -> MeOut:
    return me_out(user)


@router.patch("/users/me", response_model=MeOut, response_model_by_alias=True, summary="Update own profile")
async def update_me(body: ProfileUpdate, user: CurrentUser, db: DbDep, ctx: CtxDep) -> MeOut:
    from app.audit.service import record_audit

    changes = body.model_dump(exclude_unset=True)
    for key, value in changes.items():
        setattr(user, key, value)
    await record_audit(db, "user.profile_update", actor_id=user.id, resource_type="user", resource_id=user.id,
                       details={"fields": sorted(changes)}, context=ctx)
    await db.flush()
    await db.refresh(user)
    return me_out(user)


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
