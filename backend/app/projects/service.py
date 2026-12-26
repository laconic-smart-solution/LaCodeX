"""Projects inside a developer's personal workspace."""

from __future__ import annotations

import asyncio
import os
import re
import shutil
import uuid
from datetime import UTC, datetime
from pathlib import Path

from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.audit.service import RequestContext, record_audit
from app.core.errors import ConflictError, NotFoundError
from app.models import CodingSession, Project, Repository, Workspace
from app.models.enums import ACTIVE_SESSION_STATUSES
from app.schemas.workspaces import ProjectCreate, ProjectUpdate
from app.workspaces.service import WorkspaceService


def slugify(name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
    return (slug or "project")[:80]


class ProjectService:
    def __init__(self, db: AsyncSession, workspaces: WorkspaceService) -> None:
        self.db = db
        self.workspaces = workspaces

    def directory(self, ws: Workspace, project: Project) -> Path:
        return self.workspaces.layout(ws).projects / project.slug

    async def get_owned(self, project_id: uuid.UUID, owner_id: uuid.UUID) -> Project:
        project = await self.db.get(Project, project_id)
        # Same response for "missing" and "someone else's" to avoid leaking existence.
        if not project or project.owner_id != owner_id or project.deleted_at is not None:
            raise NotFoundError("Project not found")
        return project

    async def repository(self, project_id: uuid.UUID) -> Repository | None:
        return await self.db.scalar(select(Repository).where(Repository.project_id == project_id))

    async def list(self, ws: Workspace, *, limit: int, offset: int) -> tuple[list[Project], int]:
        stmt = select(Project).where(Project.workspace_id == ws.id, Project.deleted_at.is_(None))
        total = await self.db.scalar(select(func.count()).select_from(stmt.subquery()))
        rows = (await self.db.scalars(stmt.order_by(Project.updated_at.desc()).limit(limit).offset(offset))).all()
        return list(rows), int(total or 0)

    async def create(self, ws: Workspace, data: ProjectCreate, ctx: RequestContext | None = None) -> Project:
        slug = data.slug or slugify(data.name)
        if await self.db.scalar(select(Project.id).where(Project.workspace_id == ws.id, Project.slug == slug)):
            if data.slug:
                raise ConflictError("A project with this slug already exists")
            slug = f"{slug}-{uuid.uuid4().hex[:6]}"
        project = Project(workspace_id=ws.id, owner_id=ws.owner_id, name=data.name, slug=slug,
                          description=data.description, instructions=data.instructions)
        self.db.add(project)
        try:
            await self.db.flush()
        except IntegrityError as exc:
            raise ConflictError("A project with this slug already exists") from exc
        await asyncio.to_thread(self.directory(ws, project).mkdir, parents=True, exist_ok=True)
        await record_audit(self.db, "project.create", actor_id=ws.owner_id, resource_type="project",
                           resource_id=project.id, details={"slug": slug}, context=ctx)
        return project

    async def update(self, project: Project, data: ProjectUpdate, ctx: RequestContext | None = None) -> Project:
        changes = data.model_dump(exclude_unset=True)
        for key, value in changes.items():
            setattr(project, key, value)
        await self.db.flush()
        await record_audit(self.db, "project.update", actor_id=project.owner_id, resource_type="project",
                           resource_id=project.id, details={"fields": sorted(changes)}, context=ctx)
        await self.db.refresh(project)
        return project

    async def delete(self, ws: Workspace, project: Project, ctx: RequestContext | None = None) -> None:
        active = await self.db.scalar(select(func.count()).select_from(CodingSession).where(
            CodingSession.project_id == project.id, CodingSession.status.in_(list(ACTIVE_SESSION_STATUSES))))
        if active:
            raise ConflictError("Stop the project's active sessions before deleting it")
        src = self.directory(ws, project)
        # Files are moved to the workspace trash (recoverable), not destroyed.
        trash = self.workspaces.layout(ws).trash / f"{project.slug}-{datetime.now(UTC):%Y%m%dT%H%M%S}"

        def _move() -> None:
            if src.exists() and not os.path.islink(src):
                trash.parent.mkdir(parents=True, exist_ok=True)
                shutil.move(str(src), str(trash))

        await asyncio.to_thread(_move)
        slug = project.slug
        project.deleted_at = datetime.now(UTC)
        project.slug = f"{slug[:80]}-deleted-{uuid.uuid4().hex[:8]}"  # the name can be used again
        await self.db.execute(update(CodingSession).where(
            CodingSession.project_id == project.id, CodingSession.deleted_at.is_(None)
        ).values(deleted_at=project.deleted_at))
        await self.db.flush()
        await record_audit(self.db, "project.delete", actor_id=project.owner_id, resource_type="project",
                           resource_id=project.id, details={"slug": slug, "trash": trash.name}, context=ctx)
