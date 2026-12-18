"""User management, role assignment and identity → user resolution."""

from __future__ import annotations

import asyncio
import uuid
from datetime import UTC, datetime

from sqlalchemy import delete, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.audit.service import RequestContext, record_audit
from app.core.errors import AuthenticationError, ConflictError, NotFoundError, ValidationFailedError
from app.models import Department, DeviceToken, Role, User, UserRole
from app.models.enums import ClaudeEligibilityStatus, RoleName
from app.schemas.users import DepartmentCreate, UserCreate, UserUpdate
from app.security.auth import Identity
from app.security.passwords import hash_password
from app.workspaces.service import WorkspaceService


class UserService:
    def __init__(self, db: AsyncSession, workspaces: WorkspaceService) -> None:
        self.db = db
        self.workspaces = workspaces

    async def get(self, user_id: uuid.UUID) -> User:
        user = await self.db.get(User, user_id)
        if not user:
            raise NotFoundError("User not found")
        return user

    async def get_by_username(self, username: str) -> User | None:
        return await self.db.scalar(select(User).where(User.username == username))

    async def resolve_identity(self, identity: Identity) -> User:
        if identity.is_local_user_id:
            try:
                user = await self.db.get(User, uuid.UUID(identity.subject))
            except ValueError:
                user = None
        elif identity.provider == "sso":
            user = await self._user_for_sso(identity)
        else:
            user = await self.db.scalar(
                select(User).where(or_(User.external_subject == identity.subject, User.username == identity.subject.lower()))
            )
        if not user:
            raise AuthenticationError("User is not registered in Laconic AI Workspace")
        if not user.is_active:
            raise AuthenticationError("User account is deactivated")
        return user

    async def _user_for_sso(self, identity: Identity) -> User | None:
        user = await self.db.scalar(select(User).where(User.external_subject == identity.subject))
        if user is None and identity.email:
            user = await self.db.scalar(select(User).where(func.lower(User.email) == identity.email.lower()))
        if user is None and identity.username:
            user = await self.db.scalar(select(User).where(User.username == identity.username.lower()))
        if user is None:
            return None
        if user.external_subject and user.external_subject != identity.subject:
            raise AuthenticationError("This account is linked to a different sign-in")
        if not user.external_subject:
            user.external_subject = identity.subject
            user.auth_provider = "sso"
        return user

    async def list(self, *, search: str | None, department: str | None, active: bool | None,
                   limit: int, offset: int) -> tuple[list[User], int]:
        stmt = select(User)
        if search:
            like = f"%{search.lower()}%"
            stmt = stmt.where(or_(func.lower(User.username).like(like), func.lower(User.email).like(like),
                                  func.lower(User.display_name).like(like), func.lower(User.employee_id).like(like)))
        if department:
            stmt = stmt.join(Department, User.department_id == Department.id).where(Department.code == department)
        if active is not None:
            stmt = stmt.where(User.is_active == active)
        total = await self.db.scalar(select(func.count()).select_from(stmt.subquery()))
        rows = (await self.db.scalars(stmt.order_by(User.username).limit(limit).offset(offset))).all()
        return list(rows), int(total or 0)

    async def _department(self, code: str | None) -> uuid.UUID | None:
        if code is None:
            return None
        dep = await self.db.scalar(select(Department).where(Department.code == code))
        if not dep:
            raise ValidationFailedError(f"Unknown department '{code}'")
        return dep.id

    async def _set_roles(self, user: User, roles: list[RoleName], actor_id: uuid.UUID | None) -> None:
        role_rows = (await self.db.scalars(select(Role).where(Role.name.in_([r.value for r in roles])))).all()
        if len(role_rows) != len(set(roles)):
            raise ValidationFailedError("Unknown role")
        await self.db.execute(delete(UserRole).where(UserRole.user_id == user.id))
        for role in role_rows:
            self.db.add(UserRole(user_id=user.id, role_id=role.id, assigned_by=actor_id))
        await self.db.flush()
        await self.db.refresh(user, attribute_names=["roles"])

    async def create(self, data: UserCreate, *, actor_id: uuid.UUID | None, ctx: RequestContext | None = None) -> User:
        now = datetime.now(UTC)
        user = User(
            employee_id=data.employee_id,
            username=data.username,
            email=str(data.email).lower(),
            display_name=data.display_name,
            department_id=await self._department(data.department_code),
            monthly_budget_usd=data.monthly_budget_usd,
            external_subject=data.external_subject,
            claude_access_eligible=data.claude_access_eligible.value,
            claude_eligibility_note=data.claude_eligibility_note,
            claude_eligibility_updated_at=now if data.claude_access_eligible != ClaudeEligibilityStatus.PENDING else None,
            claude_eligibility_updated_by=actor_id if data.claude_access_eligible != ClaudeEligibilityStatus.PENDING else None,
        )
        self.db.add(user)
        try:
            await self.db.flush()
        except IntegrityError as exc:
            raise ConflictError("A user with this employee id, username or email already exists") from exc
        await self._set_roles(user, data.roles, actor_id)
        workspace = await self.workspaces.provision_for(user, actor_id=actor_id, ctx=ctx)
        await record_audit(self.db, "user.create", actor_id=actor_id, resource_type="user", resource_id=user.id,
                           details={"username": user.username, "roles": [r.value for r in data.roles],
                                    "workspace_id": str(workspace.id)}, context=ctx)
        await self.db.refresh(user, attribute_names=["department", "roles"])
        return user

    async def register_from_authorize_server(
        self,
        *,
        employee_id: str,
        username: str,
        email: str,
        display_name: str,
        external_subject: str,
        ctx: RequestContext | None,
    ) -> User:
        """Create the workspace user for an authorize-server account, or link one that already exists."""
        email = email.lower()
        username = username.strip().lower()
        by_name = await self.get_by_username(username)
        by_email = await self.db.scalar(select(User).where(func.lower(User.email) == email))
        if by_name is not None and by_email is not None and by_name.id != by_email.id:
            raise ConflictError("A user with this username or email already exists")
        existing = by_name or by_email
        if existing is not None:
            if existing.external_subject and existing.external_subject != external_subject:
                raise ConflictError("This account is linked to a different sign-in")
            if not existing.external_subject:
                existing.external_subject = external_subject
                existing.auth_provider = "sso"
                await self.db.flush()
            return existing
        user = await self.create(
            UserCreate(
                employee_id=employee_id,
                username=username,
                email=email,
                display_name=display_name,
                roles=[RoleName.DEVELOPER],
                external_subject=external_subject,
                claude_access_eligible=ClaudeEligibilityStatus.PENDING,
                claude_eligibility_note="Registered through the authorize server; awaiting admin approval",
            ),
            actor_id=None,
            ctx=ctx,
        )
        user.auth_provider = "sso"
        await self.db.flush()
        return user

    async def update(self, user_id: uuid.UUID, data: UserUpdate, *, actor_id: uuid.UUID | None,
                     ctx: RequestContext | None = None) -> User:
        user = await self.get(user_id)
        changes = data.model_dump(exclude_unset=True)
        if "department_code" in changes:
            user.department_id = await self._department(changes.pop("department_code"))
        roles = changes.pop("roles", None)
        if "email" in changes and changes["email"] is not None:
            changes["email"] = str(changes["email"]).lower()
        if changes.get("is_active") is False and actor_id == user.id:
            raise ValidationFailedError("You cannot deactivate your own account")
        eligibility_changed = "claude_access_eligible" in changes and changes["claude_access_eligible"] is not None
        if eligibility_changed:
            val = changes["claude_access_eligible"]
            changes["claude_access_eligible"] = val.value if isinstance(val, ClaudeEligibilityStatus) else str(val)
            user.claude_eligibility_updated_at = datetime.now(UTC)
            user.claude_eligibility_updated_by = actor_id
        for key, value in changes.items():
            setattr(user, key, value)
        if roles is not None:
            await self._set_roles(user, roles, actor_id)
        # Immediately revoke active device tokens on deactivation or removal of Claude eligibility.
        if changes.get("is_active") is False or (
            eligibility_changed and user.claude_access_eligible != ClaudeEligibilityStatus.APPROVED.value
        ):
            from sqlalchemy import update as sa_update

            await self.db.execute(
                sa_update(DeviceToken)
                .where(DeviceToken.user_id == user.id, DeviceToken.revoked_at.is_(None))
                .values(revoked_at=datetime.now(UTC))
            )
        try:
            await self.db.flush()
        except IntegrityError as exc:
            raise ConflictError("Email already in use") from exc
        action = "user.deactivate" if changes.get("is_active") is False else (
            "user.activate" if changes.get("is_active") is True else "user.update")
        await record_audit(self.db, action, actor_id=actor_id, resource_type="user", resource_id=user.id,
                           details={"fields": sorted(data.model_dump(exclude_unset=True).keys())}, context=ctx)
        await self.db.refresh(user)
        await self.db.refresh(user, attribute_names=["department", "roles"])
        return user

    async def set_password(self, user: User, password: str, *, actor_id: uuid.UUID | None,
                           ctx: RequestContext | None = None) -> None:
        user.password_hash = await asyncio.to_thread(hash_password, password)
        await record_audit(self.db, "user.password_set", actor_id=actor_id, resource_type="user",
                           resource_id=user.id, context=ctx)
        await self.db.flush()

    async def mark_login(self, user: User, ctx: RequestContext | None, provider: str) -> None:
        user.last_login_at = datetime.now(UTC)
        await record_audit(self.db, "auth.login", actor_id=user.id, resource_type="user", resource_id=user.id,
                           details={"provider": provider}, context=ctx)

    async def create_department(self, data: DepartmentCreate, actor_id: uuid.UUID) -> Department:
        dep = Department(code=data.code, name=data.name, description=data.description)
        self.db.add(dep)
        try:
            await self.db.flush()
        except IntegrityError as exc:
            raise ConflictError("Department code already exists") from exc
        await record_audit(self.db, "department.create", actor_id=actor_id, resource_type="department",
                           resource_id=dep.id, details={"code": dep.code})
        return dep
