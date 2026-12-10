"""Administrative command line (run on the server, from the backend directory).

Bootstraps the first SUPER_ADMIN and lists users; everything else is done through the API.

    python -m app.cli create-user --username admin --email admin@example.com --role SUPER_ADMIN
    python -m app.cli list-users
"""

from __future__ import annotations

import argparse
import asyncio
import sys

from app.core.config import get_settings
from app.core.errors import AppError
from app.database.session import Database
from app.models.enums import RoleName
from app.runtime.provider import build_runtime_provider
from app.schemas.users import UserCreate
from app.users.service import UserService
from app.workspaces.service import WorkspaceService


async def _create_user(args: argparse.Namespace) -> int:
    settings = get_settings()
    database = Database(settings)
    try:
        async with database.session() as db:
            users = UserService(db, WorkspaceService(db, build_runtime_provider(settings), settings))
            data = UserCreate(employee_id=args.employee_id or args.username, username=args.username, email=args.email,
                              display_name=args.display_name or args.username, department_code=args.department,
                              roles=args.role or [RoleName.DEVELOPER])
            user = await users.create(data, actor_id=None)
            print(f"created user {user.username} ({user.id}) roles={sorted(user.role_names)}")
        return 0
    finally:
        await database.dispose()


async def _list_users(_: argparse.Namespace) -> int:
    settings = get_settings()
    database = Database(settings)
    try:
        async with database.session() as db:
            users = UserService(db, WorkspaceService(db, build_runtime_provider(settings), settings))
            items, total = await users.list(search=None, department=None, active=None, limit=1000, offset=0)
            for u in items:
                print(f"{u.username:24} {u.email:36} {'active' if u.is_active else 'inactive':8} "
                      f"{','.join(sorted(u.role_names))}")
            print(f"{total} user(s)")
        return 0
    finally:
        await database.dispose()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m app.cli", description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest="command", required=True)
    c = sub.add_parser("create-user", help="Create a user (and their workspace)")
    c.add_argument("--username", required=True)
    c.add_argument("--email", required=True)
    c.add_argument("--display-name")
    c.add_argument("--employee-id")
    c.add_argument("--department", help="Existing department code")
    c.add_argument("--role", action="append", choices=[r.value for r in RoleName],
                   help="Repeat for several roles (default DEVELOPER)")
    c.set_defaults(func=_create_user)
    ls = sub.add_parser("list-users", help="List users")
    ls.set_defaults(func=_list_users)
    args = parser.parse_args(argv)
    try:
        return asyncio.run(args.func(args))
    except AppError as exc:
        print(f"error: {exc.message}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
