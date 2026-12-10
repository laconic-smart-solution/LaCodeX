from __future__ import annotations

from fastapi import APIRouter

from app.api.deps import ContainerDep, CtxDep, CurrentUser, WorkspaceServiceDep
from app.schemas.common import ERROR_RESPONSES
from app.schemas.workspaces import BackupOut, WorkspaceOut, WorkspaceStatusOut

router = APIRouter(prefix="/workspaces", tags=["workspaces"], responses=ERROR_RESPONSES)


@router.get("/me", response_model=WorkspaceOut, summary="My personal workspace")
async def my_workspace(user: CurrentUser, workspaces: WorkspaceServiceDep) -> WorkspaceOut:
    return WorkspaceOut.model_validate(await workspaces.get_for_owner(user.id))


@router.post("/me/start", response_model=WorkspaceOut, summary="Start (and recover) my workspace")
async def start_workspace(user: CurrentUser, workspaces: WorkspaceServiceDep, ctx: CtxDep) -> WorkspaceOut:
    ws = await workspaces.get_for_owner(user.id)
    return WorkspaceOut.model_validate(await workspaces.start(ws, user.id, ctx))


@router.post("/me/stop", response_model=WorkspaceOut, summary="Stop my workspace")
async def stop_workspace(user: CurrentUser, workspaces: WorkspaceServiceDep, ctx: CtxDep) -> WorkspaceOut:
    ws = await workspaces.get_for_owner(user.id)
    if await workspaces.active_session_count(ws):
        from app.core.errors import ConflictError

        raise ConflictError("Stop running coding sessions first")
    return WorkspaceOut.model_validate(await workspaces.stop(ws, user.id, ctx))


@router.get("/me/status", response_model=WorkspaceStatusOut, summary="Workspace status and storage usage")
async def workspace_status(user: CurrentUser, workspaces: WorkspaceServiceDep,
                           container: ContainerDep) -> WorkspaceStatusOut:
    ws = await workspaces.get_for_owner(user.id)
    used = await workspaces.refresh_storage(ws)
    return WorkspaceStatusOut(workspace_id=ws.id, status=ws.status, storage_used_bytes=used,
                              storage_quota_bytes=ws.storage_quota_mb * 1024 * 1024,
                              active_sessions=await workspaces.active_session_count(ws),
                              runtime_provider=container.runtime.name,
                              isolation_level=container.runtime.isolation_level)


@router.post("/me/backups", response_model=BackupOut, status_code=201, summary="Back up my workspace")
async def backup_workspace(user: CurrentUser, workspaces: WorkspaceServiceDep) -> BackupOut:
    ws = await workspaces.get_for_owner(user.id)
    path, size = await workspaces.backup(ws, user.id)
    return BackupOut(workspace_id=ws.id, file_name=path.name, size_bytes=size, created_at=ws.last_backup_at)


@router.get("/me/backups", response_model=list[BackupOut], summary="List my workspace backups")
async def list_backups(user: CurrentUser, workspaces: WorkspaceServiceDep) -> list[BackupOut]:
    ws = await workspaces.get_for_owner(user.id)
    return [BackupOut(workspace_id=ws.id, file_name=p.name, size_bytes=s, created_at=t)
            for p, s, t in await workspaces.list_backups(ws)]
