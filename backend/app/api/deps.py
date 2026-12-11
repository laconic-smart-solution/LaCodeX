"""FastAPI dependencies: container access, DB session, authentication, authorization, services."""

from __future__ import annotations

from collections.abc import AsyncIterator, Callable
from typing import Annotated

from fastapi import Depends
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.requests import HTTPConnection

from app.audit.service import RequestContext
from app.claude.sessions import ClaudeAgentService, ClaudeSessionService
from app.core.container import Container
from app.core.errors import PermissionDeniedError, RateLimitedError
from app.devices.service import DeviceService
from app.files.service import FileService
from app.github.service import GitHubService, GitService
from app.models import User
from app.models.enums import Permission
from app.projects.service import ProjectService
from app.usage.service import UsageService
from app.users.service import UserService
from app.workspaces.service import WorkspaceService


def get_container(conn: HTTPConnection) -> Container:
    return conn.app.state.container


ContainerDep = Annotated[Container, Depends(get_container)]


async def get_db(container: ContainerDep) -> AsyncIterator[AsyncSession]:
    async with container.database.sessionmaker() as session:
        try:
            yield session
            await session.commit()
        except BaseException:
            await session.rollback()
            raise


# scope="function": the transaction commits *before* the response is sent, so a
# failed commit is reported to the client instead of silently lost.
DbDep = Annotated[AsyncSession, Depends(get_db, scope="function")]


def client_ip(conn: HTTPConnection) -> str | None:
    peer = conn.client.host if conn.client else None
    forwarded = conn.headers.get("x-forwarded-for")
    if forwarded and peer in conn.app.state.container.settings.trusted_proxy_ips:
        return forwarded.split(",")[0].strip()
    return peer


def request_context(conn: HTTPConnection) -> RequestContext:
    return RequestContext(ip_address=client_ip(conn), user_agent=conn.headers.get("user-agent"))


CtxDep = Annotated[RequestContext, Depends(request_context)]


def workspace_service(container: ContainerDep, db: DbDep) -> WorkspaceService:
    return WorkspaceService(db, container.runtime, container.settings)


WorkspaceServiceDep = Annotated[WorkspaceService, Depends(workspace_service)]


def user_service(db: DbDep, workspaces: WorkspaceServiceDep) -> UserService:
    return UserService(db, workspaces)


UserServiceDep = Annotated[UserService, Depends(user_service)]


async def authenticate(conn: HTTPConnection, container: Container, users: UserService) -> User:
    identity = await container.auth.authenticate(conn)
    user = await users.resolve_identity(identity)
    count = await container.broker.incr_window(f"ratelimit:user:{user.id}", 60)
    if count > container.settings.rate_limit_per_minute:
        raise RateLimitedError("Too many requests", details={"limit_per_minute": container.settings.rate_limit_per_minute})
    return user


async def current_user(conn: HTTPConnection, container: ContainerDep, users: UserServiceDep) -> User:
    return await authenticate(conn, container, users)


CurrentUser = Annotated[User, Depends(current_user)]


def require(*permissions: Permission) -> Callable[..., User]:
    async def _check(user: CurrentUser) -> User:
        missing = [p for p in permissions if p.value not in user.permissions]
        if missing:
            raise PermissionDeniedError("You do not have permission to perform this action",
                                        details={"required": [p.value for p in missing]})
        return user

    return _check


def project_service(db: DbDep, workspaces: WorkspaceServiceDep) -> ProjectService:
    return ProjectService(db, workspaces)


ProjectServiceDep = Annotated[ProjectService, Depends(project_service)]


def session_service(container: ContainerDep, db: DbDep) -> ClaudeSessionService:
    return ClaudeSessionService(db, container.settings)


SessionServiceDep = Annotated[ClaudeSessionService, Depends(session_service)]


def agent_service(container: ContainerDep, db: DbDep) -> ClaudeAgentService:
    return ClaudeAgentService(db, container.settings, container.runtime_service, container.events,
                              container.permissions, container.runtime)


AgentServiceDep = Annotated[ClaudeAgentService, Depends(agent_service)]


def file_service(container: ContainerDep, db: DbDep, workspaces: WorkspaceServiceDep) -> FileService:
    return FileService(db, workspaces, container.settings)


FileServiceDep = Annotated[FileService, Depends(file_service)]


def usage_service(container: ContainerDep, db: DbDep) -> UsageService:
    return UsageService(db, container.settings)


UsageServiceDep = Annotated[UsageService, Depends(usage_service)]


def github_service(container: ContainerDep, db: DbDep) -> GitHubService:
    return GitHubService(db, container.github, container.settings)


GitHubServiceDep = Annotated[GitHubService, Depends(github_service)]


def git_service(db: DbDep) -> GitService:
    return GitService(db)


GitServiceDep = Annotated[GitService, Depends(git_service)]


def device_service(container: ContainerDep, db: DbDep) -> DeviceService:
    return DeviceService(db, container.settings)


DeviceServiceDep = Annotated[DeviceService, Depends(device_service)]
