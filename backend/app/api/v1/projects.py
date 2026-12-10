from __future__ import annotations

import uuid

from fastapi import APIRouter, Query, Response, status

from app.api.deps import CtxDep, CurrentUser, ProjectServiceDep, WorkspaceServiceDep
from app.models import Project
from app.schemas.common import ERROR_RESPONSES, Page
from app.schemas.workspaces import ProjectCreate, ProjectOut, ProjectUpdate, RepositoryOut

router = APIRouter(prefix="/projects", tags=["projects"], responses=ERROR_RESPONSES)


async def _out(project: Project, projects: ProjectServiceDep) -> ProjectOut:
    out = ProjectOut.model_validate(project)
    repo = await projects.repository(project.id)
    out.repository = RepositoryOut.model_validate(repo) if repo else None
    return out


@router.post("", response_model=ProjectOut, status_code=status.HTTP_201_CREATED, summary="Create a project")
async def create_project(body: ProjectCreate, user: CurrentUser, workspaces: WorkspaceServiceDep,
                         projects: ProjectServiceDep, ctx: CtxDep) -> ProjectOut:
    ws = await workspaces.get_for_owner(user.id)
    return await _out(await projects.create(ws, body, ctx), projects)


@router.get("", response_model=Page[ProjectOut], summary="List my projects")
async def list_projects(user: CurrentUser, workspaces: WorkspaceServiceDep, projects: ProjectServiceDep,
                        limit: int = Query(50, ge=1, le=200), offset: int = Query(0, ge=0)) -> Page[ProjectOut]:
    ws = await workspaces.get_for_owner(user.id)
    rows, total = await projects.list(ws, limit=limit, offset=offset)
    return Page(items=[await _out(p, projects) for p in rows], total=total, limit=limit, offset=offset)


@router.get("/{project_id}", response_model=ProjectOut, summary="Project details")
async def get_project(project_id: uuid.UUID, user: CurrentUser, projects: ProjectServiceDep) -> ProjectOut:
    return await _out(await projects.get_owned(project_id, user.id), projects)


@router.patch("/{project_id}", response_model=ProjectOut, summary="Update a project")
async def update_project(project_id: uuid.UUID, body: ProjectUpdate, user: CurrentUser, projects: ProjectServiceDep,
                         ctx: CtxDep) -> ProjectOut:
    project = await projects.get_owned(project_id, user.id)
    return await _out(await projects.update(project, body, ctx), projects)


@router.delete("/{project_id}", status_code=status.HTTP_204_NO_CONTENT,
               summary="Delete a project (files move to the workspace trash)")
async def delete_project(project_id: uuid.UUID, user: CurrentUser, workspaces: WorkspaceServiceDep,
                         projects: ProjectServiceDep, ctx: CtxDep) -> Response:
    project = await projects.get_owned(project_id, user.id)
    ws = await workspaces.get_for_owner(user.id)
    await projects.delete(ws, project, ctx)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
