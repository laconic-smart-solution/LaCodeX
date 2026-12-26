from __future__ import annotations

import uuid
from datetime import UTC, datetime
from decimal import Decimal
from typing import Annotated

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func, select

from app.api.deps import (
    AgentServiceDep,
    ContainerDep,
    CtxDep,
    DbDep,
    UsageServiceDep,
    UserServiceDep,
    WorkspaceServiceDep,
    require,
)
from app.audit.service import record_audit
from app.billing.catalog import CREDIT_MAX, CREDIT_MIN
from app.billing.checkout import CheckoutService
from app.billing.credits import credit_balance, manual_topup
from app.billing.payni import PayniClient
from app.core.errors import NotFoundError
from app.models import (
    AuditLog,
    BillingPayment,
    CodingSession,
    Project,
    Repository,
    RuntimeInstance,
    RuntimeWorker,
    User,
    Workspace,
)
from app.models.enums import ACTIVE_SESSION_STATUSES, Permission, RuntimeStatus
from app.schemas.common import ERROR_RESPONSES, ORMModel, Page
from app.schemas.sessions import SessionEventOut, SessionOut
from app.schemas.users import UserOut
from app.schemas.workspaces import BackupOut, ProjectOut, RepositoryOut, WorkspaceLimitsUpdate, WorkspaceOut
from app.usage.service import day_start, month_start

router = APIRouter(prefix="/admin", tags=["admin"], responses=ERROR_RESPONSES)

DashboardUser = Annotated[User, Depends(require(Permission.ADMIN_DASHBOARD))]
UsersReader = Annotated[User, Depends(require(Permission.USERS_READ))]
UsersWriter = Annotated[User, Depends(require(Permission.USERS_WRITE))]


class ManualTopUpIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    amount: Decimal = Field(ge=CREDIT_MIN, le=CREDIT_MAX, decimal_places=2, allow_inf_nan=False)
    request_id: uuid.UUID


class BillingPaymentOut(ORMModel):
    reference: str
    kind: str
    label: str
    amount: str
    currency: str
    status: str
    paid_at: datetime | None
    received_at: datetime | None
    received_by: uuid.UUID | None
    created_at: datetime
    timezone: str | None


def _payment_out(payment: BillingPayment) -> BillingPaymentOut:
    def timestamp(value: datetime) -> datetime:
        if value.tzinfo is None and payment.timezone == "UTC":
            return value.replace(tzinfo=UTC)
        return value

    return BillingPaymentOut(
        reference=payment.reference,
        kind=payment.kind,
        label=payment.label,
        amount=f"{payment.amount:.2f}",
        currency=payment.currency,
        status=payment.status,
        paid_at=payment.paid_at,
        received_at=timestamp(payment.received_at) if payment.received_at else None,
        received_by=payment.received_by,
        created_at=timestamp(payment.created_at),
        timezone=payment.timezone,
    )


def _checkout(container: ContainerDep) -> CheckoutService:
    settings = container.settings
    payni = PayniClient(
        settings.payni_base_url,
        settings.payni_app_id,
        settings.payni_app_secret.get_secret_value(),
    )
    return CheckoutService(container.broker, payni, settings.payni_currency)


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
        select(CodingSession.status, func.count()).where(CodingSession.deleted_at.is_(None))
        .group_by(CodingSession.status))).all())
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
async def admin_users(db: DbDep, _: UsersReader,
                      limit: int = Query(100, ge=1, le=500), offset: int = Query(0, ge=0)) -> Page[UserOut]:
    total = await db.scalar(select(func.count()).select_from(User))
    rows = (await db.scalars(select(User).order_by(User.username).limit(limit).offset(offset))).all()
    return Page(items=[UserOut.model_validate(u) for u in rows], total=int(total or 0), limit=limit, offset=offset)


def _admin_session_out(session: CodingSession) -> SessionOut:
    out = SessionOut.model_validate(session)
    out.resumable = False
    return out


async def _owned_session(db: DbDep, user_id: uuid.UUID, session_id: uuid.UUID) -> CodingSession:
    session = await db.get(CodingSession, session_id)
    if session is None or session.user_id != user_id or session.deleted_at is not None:
        raise NotFoundError("Session not found")
    return session


@router.get("/users/{user_id}", response_model=UserOut, response_model_by_alias=True, summary="User details")
async def admin_user(user_id: uuid.UUID, users: UserServiceDep, _: UsersReader) -> UserOut:
    return UserOut.model_validate(await users.get(user_id))


@router.get("/users/{user_id}/activity", summary="A user's project count, session count, and estimated cost")
async def admin_user_activity(user_id: uuid.UUID, db: DbDep, users: UserServiceDep, _: UsersReader) -> dict:
    await users.get(user_id)
    project_count = await db.scalar(select(func.count()).select_from(Project).where(
        Project.owner_id == user_id, Project.deleted_at.is_(None)))
    session_count = await db.scalar(select(func.count()).select_from(CodingSession).where(
        CodingSession.user_id == user_id, CodingSession.deleted_at.is_(None)))
    # Deleted chats still count here: that money was spent.
    cost = await db.scalar(
        select(func.coalesce(func.sum(CodingSession.estimated_cost_usd), 0)).where(CodingSession.user_id == user_id)
    )
    return {
        "project_count": int(project_count or 0),
        "credit_balance_usd": str(await credit_balance(db, user_id)),
        "session_count": int(session_count or 0),
        "estimated_cost_usd": str(cost or 0),
        "cost_note": "Estimated cost from each session. This is not an invoice.",
    }


@router.get(
    "/users/{user_id}/payments",
    response_model=list[BillingPaymentOut],
    summary="A user's Payni and manual credit transactions",
)
async def admin_user_payments(
    user_id: uuid.UUID, db: DbDep, users: UserServiceDep, container: ContainerDep, _: UsersReader
) -> list[BillingPaymentOut]:
    await users.get(user_id)
    payments = await _checkout(container).list_credit_payments(db, user_id)
    return [_payment_out(payment) for payment in payments]


@router.post("/users/{user_id}/manual-topups", response_model=BillingPaymentOut,
             summary="Add credit to a user's account")
async def admin_manual_topup(
    user_id: uuid.UUID, body: ManualTopUpIn, db: DbDep, actor: UsersWriter, ctx: CtxDep,
) -> BillingPaymentOut:
    payment = await manual_topup(
        db, user_id=user_id, amount=body.amount, request_id=body.request_id, admin_id=actor.id, context=ctx,
    )
    return _payment_out(payment)


@router.post(
    "/users/{user_id}/payments/{reference}/receive",
    response_model=BillingPaymentOut,
    summary="Confirm a paid credit top-up was received",
)
async def admin_receive_payment(
    user_id: uuid.UUID,
    reference: str,
    db: DbDep,
    users: UserServiceDep,
    container: ContainerDep,
    actor: UsersWriter,
) -> BillingPaymentOut:
    await users.get(user_id)
    payment = await _checkout(container).receive_credit(db, user_id, reference, actor.id)
    return _payment_out(payment)


@router.get("/users/{user_id}/projects", response_model=Page[ProjectOut], summary="A user's projects")
async def admin_user_projects(user_id: uuid.UUID, db: DbDep, users: UserServiceDep, _: UsersReader,
                              limit: int = Query(50, ge=1, le=200), offset: int = Query(0, ge=0)) -> Page[ProjectOut]:
    await users.get(user_id)
    stmt = select(Project).where(Project.owner_id == user_id, Project.deleted_at.is_(None))
    total = await db.scalar(select(func.count()).select_from(stmt.subquery()))
    rows = (await db.scalars(stmt.order_by(Project.updated_at.desc()).limit(limit).offset(offset))).all()
    items: list[ProjectOut] = []
    for project in rows:
        out = ProjectOut.model_validate(project)
        repo = await db.scalar(select(Repository).where(Repository.project_id == project.id))
        out.repository = RepositoryOut.model_validate(repo) if repo else None
        items.append(out)
    return Page(items=items, total=int(total or 0), limit=limit, offset=offset)


@router.get("/users/{user_id}/sessions", response_model=Page[SessionOut], summary="A user's sessions and estimated cost")
async def admin_user_sessions(user_id: uuid.UUID, db: DbDep, users: UserServiceDep, _: UsersReader,
                              project_id: uuid.UUID | None = None, limit: int = Query(50, ge=1, le=200),
                              offset: int = Query(0, ge=0)) -> Page[SessionOut]:
    await users.get(user_id)
    stmt = select(CodingSession).where(CodingSession.user_id == user_id, CodingSession.deleted_at.is_(None))
    if project_id:
        stmt = stmt.where(CodingSession.project_id == project_id)
    total = await db.scalar(select(func.count()).select_from(stmt.subquery()))
    rows = (await db.scalars(
        stmt.order_by(CodingSession.updated_at.desc())
        .limit(limit).offset(offset)
    )).all()
    return Page(items=[_admin_session_out(row) for row in rows], total=int(total or 0), limit=limit, offset=offset)


@router.get("/users/{user_id}/sessions/{session_id}", response_model=SessionOut, summary="One user session")
async def admin_user_session(user_id: uuid.UUID, session_id: uuid.UUID, db: DbDep, users: UserServiceDep,
                             _: UsersReader) -> SessionOut:
    await users.get(user_id)
    return _admin_session_out(await _owned_session(db, user_id, session_id))


@router.get("/users/{user_id}/sessions/{session_id}/events", response_model=list[SessionEventOut],
            summary="Read-only chat history for a user's session")
async def admin_user_session_events(
    user_id: uuid.UUID, session_id: uuid.UUID, db: DbDep, users: UserServiceDep, agent: AgentServiceDep,
    actor: UsersReader, ctx: CtxDep, after_sequence: int = Query(0, ge=0),
    limit: int = Query(500, ge=1, le=2000),
) -> list[dict]:
    await users.get(user_id)
    session = await _owned_session(db, user_id, session_id)
    events = await agent.event_history(session, after_sequence, limit)
    await record_audit(
        db, "admin.session_read", actor_id=actor.id, resource_type="session", resource_id=session.id,
        details={"user_id": str(user_id), "after_sequence": after_sequence, "count": len(events)}, context=ctx,
    )
    return events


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
