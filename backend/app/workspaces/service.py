"""Personal workspace lifecycle: provisioning, start/stop, quotas, backups and recovery."""

from __future__ import annotations

import asyncio
import os
import re
import uuid
import zipfile
from datetime import UTC, datetime
from decimal import Decimal
from pathlib import Path
from typing import TYPE_CHECKING

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.audit.service import RequestContext, record_audit
from app.core.config import Settings
from app.core.errors import ConflictError, NotFoundError, QuotaExceededError
from app.models import CodingSession, Workspace
from app.models.enums import ACTIVE_SESSION_STATUSES, WorkspaceStatus
from app.runtime.provider import RuntimeProvider, WorkspaceLayout

if TYPE_CHECKING:
    from app.models import User

# Never included in backups: Claude Code credentials/state and the trash folder.
_BACKUP_EXCLUDE_DIRS = {".trash", "tmp"}
_BACKUP_EXCLUDE_FILES = {".credentials.json"}


def workspace_slug(user: User) -> str:
    base = re.sub(r"[^a-z0-9-]+", "-", user.username.lower()).strip("-") or "user"
    return f"dev-{base}"[:90]


class WorkspaceService:
    def __init__(self, db: AsyncSession, runtime: RuntimeProvider, settings: Settings) -> None:
        self.db = db
        self.runtime = runtime
        self.settings = settings

    def layout(self, workspace: Workspace) -> WorkspaceLayout:
        return self.runtime.layout(workspace.slug)

    async def provision_for(self, user: User, *, actor_id: uuid.UUID | None,
                            ctx: RequestContext | None = None) -> Workspace:
        existing = await self.db.scalar(select(Workspace).where(Workspace.owner_id == user.id))
        if existing:
            return existing
        slug = workspace_slug(user)
        if await self.db.scalar(select(Workspace.id).where(Workspace.slug == slug)):
            slug = f"{slug}-{uuid.uuid4().hex[:6]}"
        ws = Workspace(
            owner_id=user.id,
            slug=slug,
            status=WorkspaceStatus.PROVISIONING,
            storage_quota_mb=self.settings.default_storage_quota_mb,
            cpu_limit=Decimal(str(self.settings.default_cpu_limit)),
            memory_limit_mb=self.settings.default_memory_limit_mb,
            runtime_provider=self.runtime.name,
        )
        self.db.add(ws)
        await self.db.flush()
        try:
            await self.runtime.provision(slug)
            ws.status = WorkspaceStatus.STOPPED
        except OSError as exc:
            ws.status = WorkspaceStatus.ERROR
            ws.config = {**ws.config, "provision_error": type(exc).__name__}
        await record_audit(self.db, "workspace.create", actor_id=actor_id, resource_type="workspace",
                           resource_id=ws.id, details={"owner_id": str(user.id), "slug": slug,
                                                       "status": ws.status}, context=ctx)
        return ws

    async def get_for_owner(self, owner_id: uuid.UUID) -> Workspace:
        ws = await self.db.scalar(select(Workspace).where(Workspace.owner_id == owner_id))
        if not ws:
            raise NotFoundError("Workspace not found")
        return ws

    async def get(self, workspace_id: uuid.UUID) -> Workspace:
        ws = await self.db.get(Workspace, workspace_id)
        if not ws:
            raise NotFoundError("Workspace not found")
        return ws

    async def start(self, ws: Workspace, actor_id: uuid.UUID, ctx: RequestContext | None = None) -> Workspace:
        if ws.status == WorkspaceStatus.ARCHIVED:
            raise ConflictError("Workspace is archived")
        await self.runtime.start(ws.slug)  # also recovers missing directories
        ws.status = WorkspaceStatus.RUNNING
        ws.last_started_at = datetime.now(UTC)
        await record_audit(self.db, "workspace.start", actor_id=actor_id, resource_type="workspace",
                           resource_id=ws.id, context=ctx)
        return ws

    async def stop(self, ws: Workspace, actor_id: uuid.UUID, ctx: RequestContext | None = None) -> Workspace:
        await self.runtime.stop(ws.slug)
        ws.status = WorkspaceStatus.STOPPED
        ws.last_stopped_at = datetime.now(UTC)
        await record_audit(self.db, "workspace.stop", actor_id=actor_id, resource_type="workspace",
                           resource_id=ws.id, context=ctx)
        return ws

    async def ensure_running(self, ws: Workspace) -> None:
        if ws.status == WorkspaceStatus.ARCHIVED:
            raise ConflictError("Workspace is archived")
        if ws.status != WorkspaceStatus.RUNNING:
            await self.runtime.start(ws.slug)
            ws.status = WorkspaceStatus.RUNNING
            ws.last_started_at = datetime.now(UTC)

    async def active_session_count(self, ws: Workspace) -> int:
        return int(await self.db.scalar(
            select(func.count()).select_from(CodingSession).where(
                CodingSession.workspace_id == ws.id, CodingSession.status.in_(list(ACTIVE_SESSION_STATUSES)))
        ) or 0)

    async def refresh_storage(self, ws: Workspace) -> int:
        ws.storage_used_bytes = await self.runtime.storage_used_bytes(ws.slug)
        return ws.storage_used_bytes

    async def check_quota(self, ws: Workspace, additional_bytes: int) -> None:
        used = await self.refresh_storage(ws)
        if used + additional_bytes > ws.storage_quota_mb * 1024 * 1024:
            raise QuotaExceededError("Workspace storage quota exceeded",
                                     details={"used_bytes": used, "quota_mb": ws.storage_quota_mb})

    async def update_limits(self, ws: Workspace, changes: dict, actor_id: uuid.UUID) -> Workspace:
        for key, value in changes.items():
            setattr(ws, key, value)
        await record_audit(self.db, "workspace.update_limits", actor_id=actor_id, resource_type="workspace",
                           resource_id=ws.id, details={k: str(v) for k, v in changes.items()})
        return ws

    # ---- backups -----------------------------------------------------------------
    def backup_dir(self, ws: Workspace) -> Path:
        return Path(self.settings.backups_root) / ws.slug

    async def backup(self, ws: Workspace, actor_id: uuid.UUID | None) -> tuple[Path, int]:
        layout = self.layout(ws)
        target_dir = self.backup_dir(ws)
        stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ")
        target = target_dir / f"{ws.slug}-{stamp}.zip"

        def _zip() -> int:
            target_dir.mkdir(parents=True, exist_ok=True)
            with zipfile.ZipFile(target, "w", compression=zipfile.ZIP_DEFLATED) as zf:
                for dirpath, dirnames, filenames in os.walk(layout.root, followlinks=False):
                    rel_dir = Path(dirpath).relative_to(layout.root)
                    if rel_dir.parts and rel_dir.parts[0] in _BACKUP_EXCLUDE_DIRS:
                        dirnames[:] = []
                        continue
                    dirnames[:] = [d for d in dirnames if not os.path.islink(os.path.join(dirpath, d))]
                    for name in filenames:
                        full = Path(dirpath) / name
                        if name in _BACKUP_EXCLUDE_FILES or full.is_symlink():
                            continue
                        zf.write(full, (rel_dir / name).as_posix())
            return target.stat().st_size

        size = await asyncio.to_thread(_zip)
        ws.last_backup_at = datetime.now(UTC)
        await record_audit(self.db, "workspace.backup", actor_id=actor_id, resource_type="workspace",
                           resource_id=ws.id, details={"file": target.name, "size_bytes": size})
        return target, size

    async def list_backups(self, ws: Workspace) -> list[tuple[Path, int, datetime]]:
        d = self.backup_dir(ws)
        if not d.exists():
            return []
        out = []
        for p in sorted(d.glob("*.zip"), reverse=True):
            st = p.stat()
            out.append((p, st.st_size, datetime.fromtimestamp(st.st_mtime, UTC)))
        return out

    async def restore(self, ws: Workspace, file_name: str, actor_id: uuid.UUID) -> None:
        """Restore a backup into the workspace (files are overwritten, nothing is deleted)."""
        if "/" in file_name or "\\" in file_name or not file_name.endswith(".zip"):
            raise NotFoundError("Backup not found")
        src = self.backup_dir(ws) / file_name
        if not src.is_file():
            raise NotFoundError("Backup not found")
        if await self.active_session_count(ws):
            raise ConflictError("Stop active sessions before restoring a backup")
        root = Path(os.path.realpath(self.layout(ws).root))

        def _extract() -> None:
            with zipfile.ZipFile(src) as zf:
                for member in zf.infolist():
                    dest = Path(os.path.realpath(root / member.filename))
                    if not dest.is_relative_to(root):
                        raise ConflictError("Backup contains an unsafe path")
                zf.extractall(root)

        await asyncio.to_thread(_extract)
        await self.runtime.provision(ws.slug)
        await record_audit(self.db, "workspace.restore", actor_id=actor_id, resource_type="workspace",
                           resource_id=ws.id, details={"file": file_name})
