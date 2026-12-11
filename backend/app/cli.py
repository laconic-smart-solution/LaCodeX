"""Administrative command line (run on the server, from the backend directory).

Bootstraps the first SUPER_ADMIN and lists users; everything else is done through the API.

    python -m app.cli create-user --username admin --email admin@example.com --role SUPER_ADMIN
    python -m app.cli list-users
    python -m app.cli set-password --all          (asks for the password; it is not echoed)
"""

from __future__ import annotations

import argparse
import asyncio
import getpass
import sys

from app.core.config import get_settings
from app.core.errors import AppError
from app.database.session import Database
from app.models.enums import ClaudeEligibilityStatus, RoleName
from app.runtime.provider import build_runtime_provider
from app.schemas.users import UserCreate, UserUpdate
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


async def _set_password(args: argparse.Namespace) -> int:
    if args.password_stdin:
        password = sys.stdin.readline().rstrip("\r\n")
    else:
        password = getpass.getpass("New password: ")
        if password != getpass.getpass("Repeat it: "):
            print("error: the two entries differ", file=sys.stderr)
            return 1
    if not 7 <= len(password) <= 128:
        print("error: the password must be 7 to 128 characters", file=sys.stderr)
        return 1
    settings = get_settings()
    database = Database(settings)
    try:
        async with database.session() as db:
            users = UserService(db, WorkspaceService(db, build_runtime_provider(settings), settings))
            if args.all:
                targets, _ = await users.list(search=None, department=None, active=None, limit=1000, offset=0)
            else:
                user = await users.get_by_username(args.username)
                if not user:
                    print(f"error: no user named {args.username}", file=sys.stderr)
                    return 1
                targets = [user]
            if args.only_missing:
                targets = [u for u in targets if not u.password_hash]
            for u in targets:
                await users.set_password(u, password, actor_id=None)
                print(f"password set for {u.username}")
            print(f"{len(targets)} user(s) updated")
        return 0
    finally:
        await database.dispose()


async def _set_eligibility(args: argparse.Namespace) -> int:
    settings = get_settings()
    database = Database(settings)
    try:
        async with database.session() as db:
            users = UserService(db, WorkspaceService(db, build_runtime_provider(settings), settings))
            user = await users.get_by_username(args.username)
            if not user:
                print(f"error: no user named {args.username}", file=sys.stderr)
                return 1
            await users.update(
                user.id,
                UserUpdate(
                    claude_access_eligible=ClaudeEligibilityStatus(args.status),
                    claude_eligibility_note=args.note,
                ),
                actor_id=None,
            )
            print(f"set claude_access_eligible={args.status} for {user.username}")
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
    pw = sub.add_parser("set-password", help="Set the password of one user or of all users")
    who = pw.add_mutually_exclusive_group(required=True)
    who.add_argument("--username")
    who.add_argument("--all", action="store_true")
    pw.add_argument("--only-missing", action="store_true", help="Skip users who already have a password")
    pw.add_argument("--password-stdin", action="store_true", help="Read the password from standard input")
    pw.set_defaults(func=_set_password)
    elig = sub.add_parser("set-eligibility", help="Set explicit Claude access eligibility for a user")
    elig.add_argument("--username", required=True)
    elig.add_argument("--status", required=True, choices=[s.value for s in ClaudeEligibilityStatus])
    elig.add_argument("--note", default=None)
    elig.set_defaults(func=_set_eligibility)
    args = parser.parse_args(argv)
    try:
        return asyncio.run(args.func(args))
    except AppError as exc:
        print(f"error: {exc.message}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
