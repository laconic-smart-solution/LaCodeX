"""Domain enumerations (stored as VARCHAR with CHECK constraints for easy migrations)."""

from __future__ import annotations

from enum import StrEnum


class RoleName(StrEnum):
    SUPER_ADMIN = "SUPER_ADMIN"
    INFRA_ADMIN = "INFRA_ADMIN"
    DEVELOPER = "DEVELOPER"
    AUDITOR = "AUDITOR"


class Permission(StrEnum):
    USERS_READ = "users:read"
    USERS_WRITE = "users:write"
    ROLES_ASSIGN = "roles:assign"
    WORKSPACES_READ_ALL = "workspaces:read_all"
    WORKSPACES_MANAGE = "workspaces:manage"
    USAGE_READ_ALL = "usage:read_all"
    AUDIT_READ = "audit:read"
    ADMIN_DASHBOARD = "admin:dashboard"
    RUNTIME_MANAGE = "runtime:manage"
    CODING_USE = "coding:use"
    LOCAL_SESSIONS = "local:sessions"


ROLE_PERMISSIONS: dict[RoleName, list[Permission]] = {
    RoleName.SUPER_ADMIN: list(Permission),
    RoleName.INFRA_ADMIN: [
        Permission.USERS_READ,
        Permission.WORKSPACES_READ_ALL,
        Permission.WORKSPACES_MANAGE,
        Permission.USAGE_READ_ALL,
        Permission.ADMIN_DASHBOARD,
        Permission.RUNTIME_MANAGE,
        Permission.CODING_USE,
        Permission.LOCAL_SESSIONS,
    ],
    RoleName.DEVELOPER: [Permission.CODING_USE, Permission.LOCAL_SESSIONS],
    RoleName.AUDITOR: [
        Permission.USERS_READ,
        Permission.WORKSPACES_READ_ALL,
        Permission.USAGE_READ_ALL,
        Permission.AUDIT_READ,
        Permission.ADMIN_DASHBOARD,
    ],
}


class SessionLocation(StrEnum):
    SERVER = "server"
    LOCAL = "local"


class ClaudeEligibilityStatus(StrEnum):
    PENDING = "PENDING"
    APPROVED = "APPROVED"
    DENIED = "DENIED"


class WorkspaceStatus(StrEnum):
    PROVISIONING = "PROVISIONING"
    STOPPED = "STOPPED"
    RUNNING = "RUNNING"
    ERROR = "ERROR"
    ARCHIVED = "ARCHIVED"


class SessionStatus(StrEnum):
    CREATED = "CREATED"
    INITIALIZING = "INITIALIZING"
    RUNNING = "RUNNING"
    WAITING_FOR_APPROVAL = "WAITING_FOR_APPROVAL"
    COMPLETED = "COMPLETED"
    FAILED = "FAILED"
    STOPPED = "STOPPED"


ACTIVE_SESSION_STATUSES = {SessionStatus.INITIALIZING, SessionStatus.RUNNING, SessionStatus.WAITING_FOR_APPROVAL}


class ApprovalStatus(StrEnum):
    PENDING = "PENDING"
    APPROVED = "APPROVED"
    DENIED = "DENIED"
    EXPIRED = "EXPIRED"
    CANCELLED = "CANCELLED"


class RuntimeKind(StrEnum):
    AGENT = "AGENT"
    TERMINAL = "TERMINAL"


class RuntimeStatus(StrEnum):
    STARTING = "STARTING"
    RUNNING = "RUNNING"
    STOPPED = "STOPPED"
    FAILED = "FAILED"


class WorkerStatus(StrEnum):
    ONLINE = "ONLINE"
    OFFLINE = "OFFLINE"
    DRAINING = "DRAINING"


class IdentityKind(StrEnum):
    LITELLM_VIRTUAL_KEY = "LITELLM_VIRTUAL_KEY"
    GITHUB_APP_INSTALLATION = "GITHUB_APP_INSTALLATION"


class CostSource(StrEnum):
    """Where a cost figure came from. Anthropic reports tokens, not money: every
    monetary figure we hold is an estimate computed from a price table."""

    CLAUDE_CODE_ESTIMATE = "CLAUDE_CODE_ESTIMATE"
    LITELLM_ESTIMATE = "LITELLM_ESTIMATE"
    PROVIDER_INVOICE = "PROVIDER_INVOICE"


def check_in(column: str, enum: type[StrEnum]) -> str:
    values = ", ".join(f"'{v.value}'" for v in enum)
    return f"{column} IN ({values})"
