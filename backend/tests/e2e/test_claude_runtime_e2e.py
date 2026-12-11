"""End-to-end: real Claude Code CLI (via the official Agent SDK) -> real LiteLLM gateway
(per-user virtual key, PostgreSQL-backed) -> local fake Anthropic API.

Proves the complete coding workflow without an Anthropic key: session creation,
streaming, tool permission approval with the real CLI, file changes, usage
records, transcript persistence and resume. Run with:  pytest -m e2e
"""

from __future__ import annotations

import asyncio
import os
import shutil
import subprocess
import sys
import time
import uuid
from pathlib import Path

import httpx
import pytest
import uvicorn
from cryptography.fernet import Fernet
from pydantic import SecretStr
from sqlalchemy import text

from app.claude.client import SdkAgentClientFactory
from app.core.config import REPO_ROOT
from app.core.container import Container
from app.core.redis import RedisBroker
from app.litellm.gateway import LiteLLMGateway
from app.litellm.user_keys import save_user_key
from app.main import create_app
from app.security.secrets import EncryptedFileSecretStore
from tests.conftest import TABLES, Api, free_port, wait_for
from tests.e2e import fake_anthropic

pytestmark = [pytest.mark.e2e, pytest.mark.integration]


def _dotenv() -> dict[str, str]:
    values = {}
    for line in (REPO_ROOT / ".env").read_text(encoding="utf-8").splitlines():
        if "=" in line and not line.lstrip().startswith("#"):
            k, v = line.split("=", 1)
            values[k.strip()] = v.strip()
    return values


@pytest.fixture(scope="module")
async def fake_upstream():
    port = free_port()
    server = uvicorn.Server(uvicorn.Config(fake_anthropic.app, host="127.0.0.1", port=port, log_level="warning"))
    task = asyncio.create_task(server.serve())
    while not server.started:
        await asyncio.sleep(0.05)
    yield f"http://127.0.0.1:{port}"
    server.should_exit = True
    await task


@pytest.fixture(scope="module")
async def litellm_gateway(fake_upstream, tmp_path_factory):
    env_values = _dotenv()
    exe = REPO_ROOT / "litellm" / ".venv" / "Scripts" / ("litellm.exe" if os.name == "nt" else "litellm")
    if not exe.exists() or not env_values.get("LITELLM_MASTER_KEY"):
        pytest.skip("LiteLLM venv or LITELLM_MASTER_KEY missing")
    port = free_port()
    cfg = tmp_path_factory.mktemp("litellm") / "config.yaml"
    models = "\n".join(
        f"  - model_name: {m}\n    litellm_params:\n      model: anthropic/{m}\n"
        f"      api_base: {fake_upstream}"
        for m in ("claude-sonnet-5-5", "claude-haiku-5-5", "claude-opus-5-5"))
    shutil.copy(REPO_ROOT / "litellm" / "laconic_byok.py", cfg.parent)
    fernet_key = Fernet.generate_key().decode()
    cfg.write_text(f"model_list:\n{models}\nlitellm_settings:\n  turn_off_message_logging: true\n"
                   "  callbacks: laconic_byok.handler\n"
                   "general_settings:\n  master_key: os.environ/LITELLM_MASTER_KEY\n"
                   "  database_url: os.environ/LITELLM_DATABASE_URL\n", encoding="utf-8")
    env = {k: v for k, v in os.environ.items() if not k.startswith(("ANTHROPIC_", "CLAUDE"))}
    env.update(LITELLM_MODE="PRODUCTION", SECRETS_DIR=str(cfg.parent / "secrets"), SECRETS_ENCRYPTION_KEY=fernet_key,
               LITELLM_MASTER_KEY=env_values["LITELLM_MASTER_KEY"], PYTHONIOENCODING="utf-8", PYTHONUTF8="1",
               DISABLE_SCHEMA_UPDATE="true", LITELLM_PRISMA_COMMAND_TIMEOUT="15",
               LITELLM_DATABASE_URL=env_values["LITELLM_DATABASE_URL"], DATABASE_URL=env_values["LITELLM_DATABASE_URL"])
    log = open(cfg.parent / "litellm.log", "wb")
    proc = subprocess.Popen([str(exe), "--config", str(cfg), "--host", "127.0.0.1", "--port", str(port)],
                            env=env, stdout=log, stderr=subprocess.STDOUT,
                            creationflags=subprocess.CREATE_NEW_PROCESS_GROUP if os.name == "nt" else 0)
    base = f"http://127.0.0.1:{port}"
    deadline = time.time() + 420
    async with httpx.AsyncClient() as c:
        while True:
            try:
                if (await c.get(f"{base}/health/readiness", timeout=3)).status_code == 200:
                    break
            except httpx.HTTPError:
                pass
            if proc.poll() is not None or time.time() > deadline:
                log.close()
                pytest.fail("LiteLLM failed to start:\n" + (cfg.parent / "litellm.log").read_text(errors="replace")[-4000:])
            await asyncio.sleep(1)
    yield {"base_url": base, "master_key": env_values["LITELLM_MASTER_KEY"],
           "secrets_dir": cfg.parent / "secrets", "fernet_key": fernet_key}
    if os.name == "nt":
        subprocess.run(["taskkill", "/PID", str(proc.pid), "/T", "/F"], capture_output=True)
    else:
        proc.terminate()
    log.close()


@pytest.fixture
async def e2e(base_settings, migrated, litellm_gateway, tmp_path):
    settings = base_settings.model_copy(update={
        "litellm_base_url": litellm_gateway["base_url"],
        "litellm_master_key": SecretStr(litellm_gateway["master_key"]),
        "claude_idle_timeout_seconds": 60,
        "redis_key_prefix": f"laconic-e2e-{uuid.uuid4().hex[:6]}",
        "workspaces_root": tmp_path / "workspaces",
    })
    secrets = EncryptedFileSecretStore(litellm_gateway["secrets_dir"], litellm_gateway["fernet_key"])
    container = Container.build(settings, broker=RedisBroker(settings), secrets=secrets,
                                gateway=LiteLLMGateway(settings, secrets), client_factory=SdkAgentClientFactory())
    async with container.database.engine.begin() as conn:
        await conn.execute(text(f"TRUNCATE {', '.join(TABLES)} CASCADE"))
    await container.startup(sweeper=False)
    app = create_app(settings, container, run_sweeper=False)
    app.state.container = container
    transport = httpx.ASGITransport(app=app, client=("127.0.0.1", 5555))
    async with httpx.AsyncClient(transport=transport, base_url="http://test/api/v1", timeout=60) as client:
        api = Api(container, client)
        create_user = api.create_user

        async def create_user_with_key(*args, **kwargs):
            user = await create_user(*args, **kwargs)
            save_user_key(secrets, uuid.UUID(user["id"]), "sk-ant-test-0123456789")
            return user

        api.create_user = create_user_with_key
        yield container, client, api
        # Revoke the virtual keys created for this test in LiteLLM.
        from app.models import User

        async with container.database.session() as db:
            for user in (await db.scalars(__import__("sqlalchemy").select(User))).all():
                await container.gateway.revoke_user(db, user)
    await container.shutdown()


async def _events(client, user, sid):
    return (await client.get(f"/sessions/{sid}/events", headers=user["headers"])).json()


async def _turns(client, user, sid, n):
    s = (await client.get(f"/sessions/{sid}", headers=user["headers"])).json()
    if s["status"] == "FAILED":
        raise AssertionError(f"session failed: {s['error_message']}\n{await _events(client, user, sid)}")
    return s["turn_count"] >= n and s["status"] in ("COMPLETED", "FAILED")


async def test_real_claude_code_through_litellm(e2e):
    container, client, api = e2e
    fake_anthropic.REQUESTS.clear()
    u = await api.create_user("e2edev")
    p = await api.project(u, "E2E")
    s = (await client.post("/sessions", json={"project_id": p["id"]}, headers=u["headers"])).json()

    # 1) plain prompt: streaming text from the real CLI
    r = await client.post(f"/sessions/{s['id']}/messages", json={"content": "Say hello"}, headers=u["headers"])
    assert r.status_code == 202
    await wait_for(lambda: _turns(client, u, s["id"], 1), timeout=180, interval=0.5)
    events = await _events(client, u, s["id"])
    types = [e["type"] for e in events]
    assert "system" in types and "session_completed" in types and "usage" in types
    texts = [e["data"]["content"] for e in events if e["type"] == "assistant_message"]
    assert any("FAKE_REPLY" in t for t in texts), events
    init = next(e for e in events if e["type"] == "system" and e["data"]["subtype"] == "init")
    assert "cwd" not in init["data"]

    # The CLI authenticated to LiteLLM with the user's virtual key; LiteLLM used the upstream key.
    model_calls = [q for q in fake_anthropic.REQUESTS if q["path"] == "/v1/messages"]
    assert model_calls and all("fake-upstream-key" in q["auth_value"] for q in model_calls)

    detail = (await client.get(f"/sessions/{s['id']}", headers=u["headers"])).json()
    assert detail["total_input_tokens"] > 0

    usage = (await client.get("/usage/history", headers=u["headers"])).json()
    assert usage["total"] >= 1 and usage["items"][0]["cost_source"] == "CLAUDE_CODE_ESTIMATE"

    # 2) tool use with permission approval by the developer
    project_dir = container.runtime.layout("dev-e2edev").projects / "e2e"
    target = project_dir / "hello_e2e.txt"
    await client.post(f"/sessions/{s['id']}/messages", json={"content": f"CREATE_FILE {target}"},
                      headers=u["headers"])

    async def pending():
        return (await client.get(f"/sessions/{s['id']}/approvals", params={"status": "PENDING"},
                                 headers=u["headers"])).json()

    approval = (await wait_for(pending, timeout=180, interval=0.5))[0]
    assert approval["tool_name"] == "Write"
    await client.post(f"/sessions/{s['id']}/approvals/{approval['id']}", json={"decision": "approve"},
                      headers=u["headers"])
    await wait_for(lambda: _turns(client, u, s["id"], 2), timeout=180, interval=0.5)
    assert target.read_text() == "created by e2e\n"
    types = [e["type"] for e in await _events(client, u, s["id"])]
    assert "file_changed" in types and "permission_resolved" in types

    # 3) stop, resume from the Claude Code transcript, continue the conversation
    await client.post(f"/sessions/{s['id']}/stop", headers=u["headers"])
    await wait_for(lambda: _gone(container, s["id"]), timeout=60)
    # Claude Code writes its transcript lazily; once the CLI has exited it must be on disk.
    stopped = (await client.get(f"/sessions/{s['id']}", headers=u["headers"])).json()
    assert stopped["status"] == "STOPPED" and stopped["resumable"] is True, stopped
    statuses = [e["data"] for e in await _events(client, u, s["id"]) if e["type"] == "session_status"]
    assert all(st.get("previous") != st["status"] for st in statuses if "previous" in st), statuses
    resumed = await client.post(f"/sessions/{s['id']}/resume", headers=u["headers"])
    assert resumed.status_code == 200, resumed.text
    await client.post(f"/sessions/{s['id']}/messages", json={"content": "And again"}, headers=u["headers"])
    await wait_for(lambda: _turns(client, u, s["id"], 3), timeout=180, interval=0.5)


async def _gone(container, sid):
    return not container.runtime_service.is_local(uuid.UUID(sid))


@pytest.mark.skipif(sys.platform != "win32", reason="checks the Windows-native CLI binary")
def test_bundled_cli_is_windows_native():
    import claude_agent_sdk

    bundled = Path(claude_agent_sdk.__file__).parent / "_bundled" / "claude.exe"
    assert bundled.exists()
    out = subprocess.run([str(bundled), "--version"], capture_output=True, text=True, timeout=60)
    assert "Claude Code" in out.stdout
