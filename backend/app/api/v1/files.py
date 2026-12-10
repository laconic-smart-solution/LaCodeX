from __future__ import annotations

import uuid
from typing import Literal

from fastapi import APIRouter, File, Form, Query, Response, UploadFile, status
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from app.api.deps import ContainerDep, CtxDep, CurrentUser, FileServiceDep, ProjectServiceDep, WorkspaceServiceDep
from app.core.errors import ValidationFailedError
from app.schemas.common import ERROR_RESPONSES

router = APIRouter(prefix="/files", tags=["files"], responses=ERROR_RESPONSES)


class FileWrite(BaseModel):
    project_id: uuid.UUID
    path: str = Field(min_length=1, max_length=1024)
    content: str = Field(max_length=10 * 1024 * 1024)
    if_match: str | None = Field(default=None, description="ETag from a previous read; rejects concurrent overwrites")
    create_only: bool = False


class FileCreate(BaseModel):
    project_id: uuid.UUID
    path: str = Field(min_length=1, max_length=1024)
    type: Literal["file", "directory"] = "file"
    content: str = ""


class FileRename(BaseModel):
    project_id: uuid.UUID
    from_path: str = Field(min_length=1, max_length=1024)
    to_path: str = Field(min_length=1, max_length=1024)


async def _scope(project_id: uuid.UUID, user, workspaces, projects):
    project = await projects.get_owned(project_id, user.id)
    ws = await workspaces.get_for_owner(user.id)
    return ws, project


@router.get("/tree", summary="Directory tree of a project")
async def file_tree(user: CurrentUser, files: FileServiceDep, workspaces: WorkspaceServiceDep,
                    projects: ProjectServiceDep, project_id: uuid.UUID, path: str = "",
                    depth: int = Query(3, ge=1, le=10), include_hidden: bool = False) -> dict:
    ws, project = await _scope(project_id, user, workspaces, projects)
    return await files.tree(ws, project, path, depth, include_hidden)


@router.get("/metadata", summary="File metadata (size, mtime, etag)")
async def file_metadata(user: CurrentUser, files: FileServiceDep, workspaces: WorkspaceServiceDep,
                        projects: ProjectServiceDep, project_id: uuid.UUID, path: str) -> dict:
    ws, project = await _scope(project_id, user, workspaces, projects)
    return (await files.metadata(ws, project, path)).as_dict()


@router.get("/content", summary="Read a text file")
async def read_file(user: CurrentUser, files: FileServiceDep, workspaces: WorkspaceServiceDep,
                    projects: ProjectServiceDep, project_id: uuid.UUID, path: str) -> dict:
    ws, project = await _scope(project_id, user, workspaces, projects)
    return await files.read(ws, project, path)


@router.put("/content", summary="Write (create or overwrite) a text file")
async def write_file(body: FileWrite, user: CurrentUser, files: FileServiceDep, workspaces: WorkspaceServiceDep,
                     projects: ProjectServiceDep, ctx: CtxDep) -> dict:
    ws, project = await _scope(body.project_id, user, workspaces, projects)
    meta = await files.write(ws, project, body.path, body.content, if_match=body.if_match,
                             create_only=body.create_only, actor_id=user.id, ctx=ctx)
    return meta.as_dict()


@router.post("", status_code=status.HTTP_201_CREATED, summary="Create a file or directory")
async def create_entry(body: FileCreate, user: CurrentUser, files: FileServiceDep, workspaces: WorkspaceServiceDep,
                       projects: ProjectServiceDep, ctx: CtxDep) -> dict:
    ws, project = await _scope(body.project_id, user, workspaces, projects)
    if body.type == "directory":
        return (await files.mkdir(ws, project, body.path, user.id, ctx)).as_dict()
    return (await files.write(ws, project, body.path, body.content, if_match=None, create_only=True,
                              actor_id=user.id, ctx=ctx, action="file.create")).as_dict()


@router.post("/rename", summary="Rename or move a file/directory within the project")
async def rename_entry(body: FileRename, user: CurrentUser, files: FileServiceDep, workspaces: WorkspaceServiceDep,
                       projects: ProjectServiceDep, ctx: CtxDep) -> dict:
    ws, project = await _scope(body.project_id, user, workspaces, projects)
    return (await files.rename(ws, project, body.from_path, body.to_path, user.id, ctx)).as_dict()


@router.delete("", status_code=status.HTTP_204_NO_CONTENT, summary="Delete (move to workspace trash)")
async def delete_entry(user: CurrentUser, files: FileServiceDep, workspaces: WorkspaceServiceDep,
                       projects: ProjectServiceDep, ctx: CtxDep, project_id: uuid.UUID, path: str,
                       recursive: bool = False) -> Response:
    ws, project = await _scope(project_id, user, workspaces, projects)
    await files.delete(ws, project, path, recursive, user.id, ctx)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/upload", status_code=status.HTTP_201_CREATED, summary="Upload a file (multipart)")
async def upload_file(user: CurrentUser, files: FileServiceDep, workspaces: WorkspaceServiceDep,
                      projects: ProjectServiceDep, ctx: CtxDep, container: ContainerDep,
                      project_id: uuid.UUID = Form(...), directory: str = Form(""),
                      overwrite: bool = Form(False), file: UploadFile = File(...)) -> dict:
    ws, project = await _scope(project_id, user, workspaces, projects)
    limit = container.settings.max_upload_bytes
    data = await file.read(limit + 1)
    if len(data) > limit:
        raise ValidationFailedError("File is too large", details={"max_bytes": limit})
    name = (file.filename or "").replace("\\", "/").split("/")[-1]
    if not name:
        raise ValidationFailedError("File name is required")
    target = f"{directory.rstrip('/')}/{name}" if directory else name
    return (await files.write(ws, project, target, data, if_match=None, create_only=not overwrite, actor_id=user.id,
                              ctx=ctx, action="file.upload")).as_dict()


@router.get("/download", summary="Download a file", response_class=FileResponse)
async def download_file(user: CurrentUser, files: FileServiceDep, workspaces: WorkspaceServiceDep,
                        projects: ProjectServiceDep, project_id: uuid.UUID, path: str) -> FileResponse:
    ws, project = await _scope(project_id, user, workspaces, projects)
    p = files.download_path(ws, project, path)
    return FileResponse(p, filename=p.name, media_type="application/octet-stream")


@router.get("/search", summary="Search file names and contents")
async def search_files(user: CurrentUser, files: FileServiceDep, workspaces: WorkspaceServiceDep,
                       projects: ProjectServiceDep, project_id: uuid.UUID,
                       q: str = Query(min_length=1, max_length=500), regex: bool = False, path: str = "",
                       glob: str | None = Query(None, max_length=200),
                       max_results: int = Query(200, ge=1, le=500)) -> dict:
    ws, project = await _scope(project_id, user, workspaces, projects)
    return await files.search(ws, project, q, regex=regex, path=path, glob=glob, max_results=max_results)
