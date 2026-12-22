"""Shared fixtures.

Integration tests use the real PostgreSQL service from ``.env`` but an isolated
schema (``laconic_test``) that is dropped and re-migrated once per test run, and
truncated between tests. Redis is replaced by the in-memory broker except in
tests marked for Redis. Claude Code is replaced by ``FakeAgentClientFactory``.
"""

from __future__ import annotations

import asyncio
import os
import socket
import subprocess
import sys
import uuid
from collections.abc import AsyncIterator
from pathlib import Path

import httpx
import pytest
from sqlalchemy import text

from app.core.config import BACKEND_DIR, Settings, get_settings
from app.core.container import Container
from app.core.redis import InMemoryBroker
from app.database.session import Database
from app.litellm.gateway import StaticGateway
from app.main import create_app
from app.models import User
from app.security.secrets import InMemorySecretStore
from tests.fakes import FakeAgentClientFactory

TEST_SCHEMA = "laconic_test"
TEST_SECRET = "test-secret-key-that-is-long-enough-0123456789"


@pytest.fixture(scope="session")
def base_settings(tmp_path_factory: pytest.TempPathFactory) -> Settings:
    env = get_settings()
    root = tmp_path_factory.mktemp("laconic")
    if env.db_type != "postgres":
        pytest.skip("Integration tests migrate an isolated PostgreSQL schema. Set DB_TYPE=postgres to run them.")
    return env.model_copy(update={
        "environment": "test",
        "db_type": "postgres",
        "db_schema": TEST_SCHEMA,
        "auth_mode": "dev",
        "auth_secret_key": __import__("pydantic").SecretStr(TEST_SECRET),
        "workspaces_root": root / "workspaces",
        "backups_root": root / "backups",
        "secrets_dir": root / "secrets",
        "log_json": False,
        "log_level": "WARNING",
        "rate_limit_per_minute": 10_000,
        "claude_idle_timeout_seconds": 30,
        "claude_approval_timeout_seconds": 20,
        "runtime_require_isolation": False,
        "db_pool_size": 5,
    })


@pytest.fixture(scope="session")
def migrated(base_settings: Settings) -> None:
    async def _drop() -> None:
        db = Database(base_settings)
        async with db.engine.begin() as conn:
            await conn.execute(text(f'DROP SCHEMA IF EXISTS "{TEST_SCHEMA}" CASCADE'))
        await db.dispose()

    asyncio.run(_drop())
    alembic = Path(sys.executable).parent / ("alembic.exe" if os.name == "nt" else "alembic")
    result = subprocess.run([str(alembic), "-x", f"schema={TEST_SCHEMA}", "upgrade", "head"], cwd=BACKEND_DIR,
                            capture_output=True, text=True, check=False)
    assert result.returncode == 0, result.stderr


TABLES = ["billing_payments", "audit_logs", "usage_records", "approval_requests", "session_events", "runtime_instances",
          "device_tokens", "coding_sessions", "devices", "repositories", "projects", "api_identities", "workspaces",
          "user_roles", "users", "departments", "runtime_workers"]


@pytest.fixture
async def container(base_settings: Settings, migrated: None) -> AsyncIterator[Container]:
    c = Container.build(base_settings, broker=InMemoryBroker(), gateway=StaticGateway(),
                        client_factory=FakeAgentClientFactory(), secrets=InMemorySecretStore())
    async with c.database.engine.begin() as conn:
        await conn.execute(text(f"TRUNCATE {', '.join(TABLES)} CASCADE"))
    await c.startup(sweeper=False)
    yield c
    await c.shutdown()


@pytest.fixture
def fake_factory(container: Container) -> FakeAgentClientFactory:
    return container.runtime_service.deps.client_factory  # type: ignore[return-value]


@pytest.fixture
async def app(base_settings: Settings, container: Container):
    application = create_app(base_settings, container, run_sweeper=False)
    application.state.container = container
    return application


@pytest.fixture
async def client(app) -> AsyncIterator[httpx.AsyncClient]:
    transport = httpx.ASGITransport(app=app, client=("127.0.0.1", 5555))
    async with httpx.AsyncClient(transport=transport, base_url="http://test/api/v1") as c:
        yield c


class Api:
    """Small helper to create users and authenticated clients."""

    def __init__(self, container: Container, client: httpx.AsyncClient) -> None:
        self.container = container
        self.client = client

    async def create_user(self, username: str, roles: list[str] | None = None, **extra) -> dict:
        from app.schemas.users import UserCreate
        from app.users.service import UserService
        from app.workspaces.service import WorkspaceService

        async with self.container.database.session() as db:
            svc = UserService(db, WorkspaceService(db, self.container.runtime, self.container.settings))
            user = await svc.create(UserCreate(employee_id=f"E-{username}", username=username,
                                               email=f"{username}@example.com", display_name=username.title(),
                                               roles=roles or ["DEVELOPER"], **extra), actor_id=None)
            uid = str(user.id)
        token, _ = self.container.auth.issue(uid)  # type: ignore[attr-defined]
        return {"id": uid, "username": username, "token": token, "headers": {"Authorization": f"Bearer {token}"}}

    async def set_password(self, user: dict, password: str) -> None:
        from app.security.passwords import hash_password

        async with self.container.database.session() as db:
            (await db.get(User, uuid.UUID(user["id"]))).password_hash = hash_password(password)

    async def project(self, user: dict, name: str = "Demo") -> dict:
        r = await self.client.post("/projects", json={"name": name}, headers=user["headers"])
        assert r.status_code == 201, r.text
        return r.json()


@pytest.fixture
def api(container: Container, client: httpx.AsyncClient) -> Api:
    return Api(container, client)


async def wait_for(predicate, timeout: float = 10.0, interval: float = 0.05):
    deadline = asyncio.get_running_loop().time() + timeout
    while True:
        value = await predicate()
        if value:
            return value
        if asyncio.get_running_loop().time() > deadline:
            raise AssertionError("condition not met in time")
        await asyncio.sleep(interval)


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]
