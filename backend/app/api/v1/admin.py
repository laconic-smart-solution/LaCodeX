from __future__ import annotations

import uuid
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select

from app.api.deps import ContainerDep, DbDep, UsageServiceDep, WorkspaceServiceDep, require
from app.models import AuditLog, CodingSession, RuntimeInstance, RuntimeWorker, User, Workspace
from app.models.enums import ACTIVE_SESSION_STATUSES, Permission, RuntimeStatus
from app.schemas.common import ERROR_RESPONSES, ORMModel, Page
from app.schemas.users import UserOut
from app.schemas.workspaces import BackupOut, WorkspaceLimitsUpdate, WorkspaceOut
from app.usage.service import day_start, month_start

router = APIRouter(prefix="/admin", tags=["admin"], responses=ERROR_RESPONSES)

DashboardUser = Annotated[User, Depends(require(Permission.ADMIN_DASHBOARD))]


class AuditLogOut(ORMModel):
    id: uuid.UUID
    actor_id: uuid.UUID | None
    actor_type: str
    action: str
    resource_type: str | None
    resource_id: str | None
    status: str
    ip_address: str | None = None
    request_id: str | None
    details: dict
    created_at: datetime


@router.get("/dashboard", summary="Platform overview")
async def dashboard(db: DbDep, usage: UsageServiceDep, container: ContainerDep, _: DashboardUser) -> dict:
    users_total = await db.scalar(select(func.count()).select_from(User))
    users_active = await db.scalar(select(func.count()).select_from(User).where(User.is_active.is_(True)))
    ws_by_status = dict((await db.execute(select(Workspace.status, func.count()).group_by(Workspace.status))).all())
    sessions_by_status = dict((await db.execute(
        select(CodingSession.status, func.count()).group_by(CodingSession.status))).all())
    running = await db.scalar(select(func.count()).select_from(RuntimeInstance).where(
        RuntimeInstance.status == RuntimeStatus.RUNNING))
    workers = (await db.scalars(select(RuntimeWorker))).all()
    return {
        "users": {"total": users_total, "active": users_active},
        "workspaces": ws_by_status,
        "sessions": sessions_by_status,
        "active_sessions": sum(v for k, v in sessions_by_status.items() if k in ACTIVE_SESSION_STATUSES),
        "runtime": {"running_instances": running, "provider": container.runtime.name,
                    "isolation_level": container.runtime.isolation_level,
                    "isolation_required": container.settings.runtime_require_isolation,
                    "workers": [{"name": w.name, "status": w.status, "isolation_level": w.isolation_level,
                                 "last_heartbeat_at": w.last_heartbeat_at} for w in workers]},
        "usage": {"today": (await usage.totals(user_id=None, since=day_start())).as_dict(),
                  "month_to_date": (await usage.totals(user_id=None, since=month_start())).as_dict()},
        "gateway": await container.gateway.health(),
    }


@router.get("/users", response_model=Page[UserOut], response_model_by_alias=True, summary="All users")
async def admin_users(db: DbDep, _: Annotated[User, Depends(require(Permission.USERS_READ))],
                      limit: int = Query(100, ge=1, le=500), offset: int = Query(0, ge=0)) -> Page[UserOut]:
    total = await db.scalar(select(func.count()).select_from(User))
    rows = (await db.scalars(select(User).order_by(User.username).limit(limit).offset(offset))).all()
    return Page(items=[UserOut.model_validate(u) for u in rows], total=int(total or 0), limit=limit, offset=offset)


@router.get("/workspaces", response_model=Page[WorkspaceOut], summary="All workspaces")
async def admin_workspaces(db: DbDep, _: Annotated[User, Depends(require(Permission.WORKSPACES_READ_ALL))],
                           status: str | None = None, limit: int = Query(100, ge=1, le=500),
                           offset: int = Query(0, ge=0)) -> Page[WorkspaceOut]:
    stmt = select(Workspace)
    if status:
        stmt = stmt.where(Workspace.status == status)
    total = await db.scalar(select(func.count()).select_from(stmt.subquery()))
    rows = (await db.scalars(stmt.order_by(Workspace.slug).limit(limit).offset(offset))).all()
    return Page(items=[WorkspaceOut.model_validate(w) for w in rows], total=int(total or 0), limit=limit,
                offset=offset)


@router.patch("/workspaces/{workspace_id}", response_model=WorkspaceOut, summary="Change workspace quotas/limits")
async def update_workspace_limits(workspace_id: uuid.UUID, body: WorkspaceLimitsUpdate,
                                  workspaces: WorkspaceServiceDep,
                                  actor: Annotated[User, Depends(require(Permission.WORKSPACES_MANAGE))]) -> WorkspaceOut:
    ws = await workspaces.get(workspace_id)
    return WorkspaceOut.model_validate(await workspaces.update_limits(ws, body.model_dump(exclude_none=True), actor.id))


@router.post("/workspaces/{workspace_id}/backups", response_model=BackupOut, status_code=201,
             summary="Back up a workspace")
async def admin_backup(workspace_id: uuid.UUID, workspaces: WorkspaceServiceDep,
                       actor: Annotated[User, Depends(require(Permission.WORKSPACES_MANAGE))]) -> BackupOut:
    ws = await workspaces.get(workspace_id)
    path, size = await workspaces.backup(ws, actor.id)
    return BackupOut(workspace_id=ws.id, file_name=path.name, size_bytes=size, created_at=ws.last_backup_at)


@router.post("/workspaces/{workspace_id}/restore", summary="Restore a workspace backup (overwrites files)")
async def admin_restore(workspace_id: uuid.UUID, file_name: str, workspaces: WorkspaceServiceDep,
                        actor: Annotated[User, Depends(require(Permission.WORKSPACES_MANAGE))]) -> dict:
    ws = await workspaces.get(workspace_id)
    await workspaces.restore(ws, file_name, actor.id)
    return {"restored": file_name}


@router.get("/usage", summary="Organization usage by user, by model and by day")
async def admin_usage(usage: UsageServiceDep, _: Annotated[User, Depends(require(Permission.USAGE_READ_ALL))],
                      since: datetime | None = None, days: int = Query(30, ge=1, le=366)) -> dict:
    start = since or month_start()
    return {
        "since": start.isoformat(),
        "totals": (await usage.totals(user_id=None, since=start)).as_dict(),
        "by_user": await usage.by_user(start),
        "by_model": await usage.by_model(start),
        "daily": await usage.daily(user_id=None, days=days),
        "cost_note": "All monetary values are estimates (see cost_source on usage records).",
    }


@router.get("/audit-logs", response_model=Page[AuditLogOut], summary="Audit log")
async def audit_logs(db: DbDep, _: Annotated[User, Depends(require(Permission.AUDIT_READ))],
                     action: str | None = None, actor_id: uuid.UUID | None = None,
                     resource_type: str | None = None, since: datetime | None = None,
                     limit: int = Query(100, ge=1, le=500), offset: int = Query(0, ge=0)) -> Page[AuditLogOut]:
    stmt = select(AuditLog)
    if action:
        stmt = stmt.where(AuditLog.action == action)
    if actor_id:
        stmt = stmt.where(AuditLog.actor_id == actor_id)
    if resource_type:
        stmt = stmt.where(AuditLog.resource_type == resource_type)
    if since:
        stmt = stmt.where(AuditLog.created_at >= since)
    total = await db.scalar(select(func.count()).select_from(stmt.subquery()))
    rows = (await db.scalars(stmt.order_by(AuditLog.created_at.desc()).limit(limit).offset(offset))).all()
    items = [AuditLogOut.model_validate({**r.__dict__, "ip_address": str(r.ip_address) if r.ip_address else None})
             for r in rows]
    return Page(items=items, total=int(total or 0), limit=limit, offset=offset)
