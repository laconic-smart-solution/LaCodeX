from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Query, status
from pydantic import BaseModel, Field

from app.api.deps import (
    CtxDep,
    CurrentUser,
    GitHubServiceDep,
    GitServiceDep,
    ProjectServiceDep,
    WorkspaceServiceDep,
    require,
)
from app.core.errors import NotFoundError
from app.models import User
from app.models.enums import Permission
from app.schemas.common import ERROR_RESPONSES
from app.schemas.workspaces import RepositoryOut

router = APIRouter(tags=["github"], responses=ERROR_RESPONSES)


class InstallationIn(BaseModel):
    installation_id: str = Field(pattern=r"^\d{1,20}$")


class LinkRepositoryIn(BaseModel):
    connection_id: uuid.UUID
    full_name: str = Field(pattern=r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$")
    clone: bool = True


class BranchIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    start_point: str | None = None
    checkout: bool = True


class CommitIn(BaseModel):
    message: str = Field(min_length=1, max_length=5000)
    paths: list[str] | None = None


class PushIn(BaseModel):
    branch: str


class PullRequestIn(BaseModel):
    head: str
    base: str | None = None
    title: str = Field(min_length=1, max_length=300)
    body: str | None = Field(default=None, max_length=60_000)
    draft: bool = False


@router.post("/github/connections", status_code=status.HTTP_201_CREATED,
             summary="Register a GitHub App installation (admin)")
async def register_installation(body: InstallationIn, github: GitHubServiceDep, ctx: CtxDep,
                                actor: Annotated[User, Depends(require(Permission.WORKSPACES_MANAGE))]) -> dict:
    identity = await github.register_installation(body.installation_id, actor, ctx)
    return {"id": str(identity.id), "installation_id": identity.external_id, "account": identity.key_alias}


@router.get("/github/connections", summary="Registered GitHub App installations")
async def list_connections(github: GitHubServiceDep, _: CurrentUser) -> list[dict]:
    return [{"id": str(i.id), "installation_id": i.external_id, "account": i.key_alias}
            for i in await github.installations()]


@router.get("/github/connections/{connection_id}/repositories", summary="Repositories available to an installation")
async def list_repositories(connection_id: uuid.UUID, github: GitHubServiceDep, _: CurrentUser) -> list[dict]:
    return await github.list_repositories(connection_id)


async def _project(project_id, user, projects, workspaces):
    project = await projects.get_owned(project_id, user.id)
    ws = await workspaces.get_for_owner(user.id)
    return project, projects.directory(ws, project)


@router.post("/projects/{project_id}/repository", response_model=RepositoryOut, status_code=201,
             summary="Link a GitHub repository to a project (and clone it)")
async def link_repository(project_id: uuid.UUID, body: LinkRepositoryIn, user: CurrentUser, github: GitHubServiceDep,
                          projects: ProjectServiceDep, workspaces: WorkspaceServiceDep, ctx: CtxDep) -> RepositoryOut:
    project, directory = await _project(project_id, user, projects, workspaces)
    repo = await github.link_repository(project, body.connection_id, body.full_name, user, ctx)
    if body.clone:
        await github.clone(repo, directory, user, ctx)
    return RepositoryOut.model_validate(repo)


@router.post("/projects/{project_id}/git/init", status_code=201, summary="Initialise a local git repository")
async def git_init(project_id: uuid.UUID, user: CurrentUser, git: GitServiceDep, projects: ProjectServiceDep,
                   workspaces: WorkspaceServiceDep, ctx: CtxDep) -> dict:
    project, directory = await _project(project_id, user, projects, workspaces)
    await git.init(directory, user, project.id, ctx)
    return {"initialized": True}


@router.get("/projects/{project_id}/git/status", summary="git status")
async def git_status(project_id: uuid.UUID, user: CurrentUser, git: GitServiceDep, projects: ProjectServiceDep,
                     workspaces: WorkspaceServiceDep) -> dict:
    _, directory = await _project(project_id, user, projects, workspaces)
    return await git.status(directory)


@router.get("/projects/{project_id}/git/diff", summary="git diff")
async def git_diff(project_id: uuid.UUID, user: CurrentUser, git: GitServiceDep, projects: ProjectServiceDep,
                   workspaces: WorkspaceServiceDep, staged: bool = False,
                   path: str | None = Query(None, max_length=1024)) -> dict:
    _, directory = await _project(project_id, user, projects, workspaces)
    if path:
        from app.security.paths import SandboxPath

        path = SandboxPath(directory).relative(SandboxPath(directory).resolve(path))
    return await git.diff(directory, staged=staged, path=path)


@router.get("/projects/{project_id}/git/branches", summary="Local and remote branches")
async def git_branches(project_id: uuid.UUID, user: CurrentUser, git: GitServiceDep, github: GitHubServiceDep,
                       projects: ProjectServiceDep, workspaces: WorkspaceServiceDep) -> dict:
    project, directory = await _project(project_id, user, projects, workspaces)
    repo = await projects.repository(project.id)
    return {"local": await git.local_branches(directory),
            "remote": await github.remote_branches(repo) if repo else []}


@router.post("/projects/{project_id}/git/branches", status_code=201, summary="Create a branch")
async def git_create_branch(project_id: uuid.UUID, body: BranchIn, user: CurrentUser, git: GitServiceDep,
                            projects: ProjectServiceDep, workspaces: WorkspaceServiceDep, ctx: CtxDep) -> dict:
    project, directory = await _project(project_id, user, projects, workspaces)
    await git.create_branch(directory, body.name, body.start_point, body.checkout, user, project.id, ctx)
    return {"branch": body.name}


@router.post("/projects/{project_id}/git/commit", status_code=201, summary="Stage and commit")
async def git_commit(project_id: uuid.UUID, body: CommitIn, user: CurrentUser, git: GitServiceDep,
                     projects: ProjectServiceDep, workspaces: WorkspaceServiceDep, ctx: CtxDep) -> dict:
    project, directory = await _project(project_id, user, projects, workspaces)
    paths = None
    if body.paths:
        from app.security.paths import SandboxPath

        sb = SandboxPath(directory)
        paths = [sb.relative(sb.resolve(p)) for p in body.paths]
    return await git.commit(directory, body.message, paths, user, project.id, ctx)


@router.post("/projects/{project_id}/git/push", summary="Push a branch to GitHub")
async def git_push(project_id: uuid.UUID, body: PushIn, user: CurrentUser, git: GitServiceDep, github: GitHubServiceDep,
                   projects: ProjectServiceDep, workspaces: WorkspaceServiceDep, ctx: CtxDep) -> dict:
    project, directory = await _project(project_id, user, projects, workspaces)
    repo = await projects.repository(project.id)
    if not repo:
        raise NotFoundError("Project has no linked repository")
    token = await github.token_for(repo)
    return await git.push(directory, body.branch, token, user, project.id, ctx)


@router.post("/projects/{project_id}/pull-requests", status_code=201, summary="Open a pull request")
async def create_pull_request(project_id: uuid.UUID, body: PullRequestIn, user: CurrentUser, github: GitHubServiceDep,
                              projects: ProjectServiceDep, ctx: CtxDep) -> dict:
    project = await projects.get_owned(project_id, user.id)
    repo = await projects.repository(project.id)
    if not repo:
        raise NotFoundError("Project has no linked repository")
    return await github.create_pull_request(repo, body.head, body.base, body.title, body.body, body.draft, user, ctx)
