"""Local git operations (real git), GitHub App client (mocked HTTP), LiteLLM gateway key handling (mocked HTTP)."""

import json
import subprocess
import uuid
from pathlib import Path

import httpx
import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from pydantic import SecretStr
from sqlalchemy import select

from app.github.service import GitHubAppClient, GitHubService
from app.litellm.gateway import LiteLLMGateway
from app.litellm.user_keys import save_user_key
from app.models import ApiIdentity, Project, Repository, User, Workspace
from app.security.secrets import InMemorySecretStore

pytestmark = pytest.mark.integration


async def test_local_git_workflow(client, api, container, tmp_path):
    u = await api.create_user("gitter")
    p = await api.project(u)
    h, pid = u["headers"], p["id"]
    assert (await client.get(f"/projects/{pid}/git/status", headers=h)).json()["error"]["code"] == "NOT_A_REPOSITORY"
    assert (await client.post(f"/projects/{pid}/git/init", headers=h)).status_code == 201
    await client.put("/files/content", json={"project_id": pid, "path": "app.py", "content": "print(1)\n"}, headers=h)
    st = (await client.get(f"/projects/{pid}/git/status", headers=h)).json()
    assert st["files"] == [{"status": "??", "path": "app.py"}] and not st["clean"]
    assert (st["additions"], st["deletions"]) == (1, 0)

    c = await client.post(f"/projects/{pid}/git/commit", json={"message": "initial"}, headers=h)
    assert c.status_code == 201 and len(c.json()["sha"]) == 40
    project_dir = container.runtime.layout("dev-gitter").projects / "demo"
    author = subprocess.run(["git", "log", "-1", "--format=%an <%ae>"], cwd=project_dir, capture_output=True,
                            text=True).stdout.strip()
    assert author == "Gitter <gitter@example.com>"

    b = await client.post(f"/projects/{pid}/git/branches", json={"name": "feature/x"}, headers=h)
    assert b.status_code == 201
    for bad in ("../evil", "-rf", "a..b", "x.lock", "with space", "a//b"):
        r = await client.post(f"/projects/{pid}/git/branches", json={"name": bad}, headers=h)
        assert r.status_code == 422, bad
    await client.put("/files/content", json={"project_id": pid, "path": "app.py", "content": "print(2)\n"}, headers=h)
    d = (await client.get(f"/projects/{pid}/git/diff", headers=h)).json()
    assert "-print(1)" in d["diff"] and "+print(2)" in d["diff"]
    st = (await client.get(f"/projects/{pid}/git/status", headers=h)).json()
    assert (st["additions"], st["deletions"]) == (1, 1)
    assert (await client.get(f"/projects/{pid}/git/diff", params={"path": "../x"}, headers=h)).status_code == 400
    branches = (await client.get(f"/projects/{pid}/git/branches", headers=h)).json()
    assert {"name": "feature/x", "current": True} in branches["local"]

    # Push to a local bare remote (no GitHub needed) to prove the push path end-to-end.
    remote = tmp_path / "remote.git"
    subprocess.run(["git", "init", "--bare", str(remote)], check=True, capture_output=True)
    subprocess.run(["git", "remote", "add", "origin", str(remote)], cwd=project_dir, check=True)
    async with container.database.session() as db:
        db.add(Repository(project_id=p["id"], owner="local", name="remote", full_name="local/remote",
                          clone_url="https://example.invalid/x.git"))
    await client.post(f"/projects/{pid}/git/commit", json={"message": "second"}, headers=h)
    r = await client.post(f"/projects/{pid}/git/push", json={"branch": "feature/x"}, headers=h)
    assert r.status_code == 200, r.text
    heads = subprocess.run(["git", "branch", "--list"], cwd=remote, capture_output=True, text=True).stdout
    assert "feature/x" in heads


@pytest.fixture
def github_key(tmp_path) -> Path:
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    path = tmp_path / "app.pem"
    path.write_bytes(key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                                       serialization.NoEncryption()))
    return path


async def test_github_app_flow(container, api, github_key):
    calls = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append((request.method, request.url.path, request.headers.get("authorization", "")))
        path = request.url.path
        if path == "/app/installations/42":
            return httpx.Response(200, json={"id": 42, "account": {"login": "laconic"}, "target_type": "Organization"})
        if path == "/app/installations/42/access_tokens":
            return httpx.Response(201, json={"token": "ghs_installationtoken1234567890", "expires_at": "x"})
        if path == "/installation/repositories":
            return httpx.Response(200, json={"repositories": [{"id": 1, "full_name": "laconic/api", "private": True,
                                                                "default_branch": "main"}]})
        if path == "/repos/laconic/api":
            return httpx.Response(200, json={"id": 1, "name": "api", "full_name": "laconic/api",
                                             "owner": {"login": "laconic"}, "default_branch": "main",
                                             "clone_url": "https://github.com/laconic/api.git"})
        if path == "/repos/laconic/api/branches":
            return httpx.Response(200, json=[{"name": "main"}, {"name": "dev"}])
        if path == "/repos/laconic/api/pulls":
            body = json.loads(request.content)
            assert body["head"] == "feature/x" and body["base"] == "main"
            return httpx.Response(201, json={"number": 7, "html_url": "https://github.com/laconic/api/pull/7",
                                             "state": "open"})
        return httpx.Response(404)

    settings = container.settings.model_copy(update={"github_app_id": "123", "github_app_private_key_path": github_key,
                                                     "github_allowed_orgs": ["laconic"]})
    gh = GitHubAppClient(settings, transport=httpx.MockTransport(handler))
    admin = await api.create_user("ghadmin", roles=["SUPER_ADMIN"])
    async with container.database.session() as db:
        actor = await db.get(User, uuid.UUID(admin["id"]))
        svc = GitHubService(db, gh, settings)
        identity = await svc.register_installation("42", actor, None)
        repos = await svc.list_repositories(identity.id)
        assert repos[0]["full_name"] == "laconic/api"
        ws_id = await db.scalar(select(Workspace.id).where(Workspace.owner_id == actor.id))
        project = Project(workspace_id=ws_id, owner_id=actor.id, name="api", slug="api")
        db.add(project)
        await db.flush()
        repo = await svc.link_repository(project, identity.id, "laconic/api", actor, None)
        assert await svc.remote_branches(repo) == ["main", "dev"]
        pr = await svc.create_pull_request(repo, "feature/x", None, "Add x", "body", False, actor, None)
        assert pr["number"] == 7
        stored = (await db.scalars(select(ApiIdentity))).all()
        assert all("ghs_" not in str(i.__dict__) for i in stored), "installation tokens are never persisted"
    # JWT for app endpoints, installation token for repo endpoints, token minted once and cached.
    assert calls[0][2].startswith("Bearer ey")
    assert sum(1 for c in calls if c[1].endswith("/access_tokens")) == 1
    assert any(c[2] == "Bearer ghs_installationtoken1234567890" for c in calls)

    other_org = settings.model_copy(update={"github_allowed_orgs": ["someone-else"]})
    async with container.database.session() as db:
        with pytest.raises(Exception, match="not an allowed organization"):
            await GitHubService(db, GitHubAppClient(other_org, transport=httpx.MockTransport(handler)),
                                other_org).register_installation("42", actor, None)


async def test_litellm_virtual_key_lifecycle(container, api):
    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append((request.url.path, request.headers.get("authorization")))
        if request.url.path == "/user/new":
            return httpx.Response(200, json={"user_id": "x"})
        if request.url.path == "/key/generate":
            body = json.loads(request.content)
            assert body["max_budget"] == 50.0 and body["rpm_limit"] == container.settings.litellm_rpm_limit
            assert "claude-sonnet-5-5" in body["models"]
            return httpx.Response(200, json={"key": "sk-virtual-raw-key-abcdef", "token": "hashed-token-id"})
        if request.url.path == "/key/delete":
            return httpx.Response(200, json={"deleted_keys": ["x"]})
        if request.url.path == "/health/liveliness":
            return httpx.Response(200, text="I'm alive!")
        return httpx.Response(404)

    settings = container.settings.model_copy(update={"litellm_master_key": SecretStr("sk-master")})
    secrets = InMemorySecretStore()
    gw = LiteLLMGateway(settings, secrets, transport=httpx.MockTransport(handler))
    u = await api.create_user("llmuser")
    async with container.database.session() as db:
        user = await db.get(User, uuid.UUID(u["id"]))
        save_user_key(secrets, user.id, "sk-ant-test-0123456789")
        cred = await gw.credential_for(db, user)
        assert cred.token == "sk-virtual-raw-key-abcdef"
        again = await gw.credential_for(db, user)
        assert again.token == cred.token
        identity = (await db.scalars(select(ApiIdentity).where(ApiIdentity.user_id == user.id))).one()
        assert identity.external_id == "hashed-token-id" and identity.secret_ref.startswith("secret://litellm/")
        assert "sk-virtual-raw-key" not in json.dumps({k: str(v) for k, v in identity.__dict__.items()})
        assert gw.agent_env(cred) == {"ANTHROPIC_BASE_URL": settings.litellm_base_url,
                                      "ANTHROPIC_AUTH_TOKEN": "sk-virtual-raw-key-abcdef"}
        await gw.revoke_user(db, user)
        assert identity.status == "REVOKED" and identity.secret_ref is None
    assert sum(1 for p, _ in seen if p == "/key/generate") == 1
    assert all(a == "Bearer sk-master" for p, a in seen if p != "/health/liveliness")
    assert (await gw.health())["reachable"] is True


async def test_litellm_key_reissued_when_secret_missing_on_this_server(container, api):
    deleted = []

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/user/new":
            return httpx.Response(200, json={"user_id": "x"})
        if request.url.path == "/key/generate":
            n = sum(1 for _ in deleted) + 1
            return httpx.Response(200, json={"key": f"sk-virtual-{n}", "token": f"token-{n}"})
        if request.url.path == "/key/delete":
            deleted.append(json.loads(request.content))
            return httpx.Response(200, json={"deleted_keys": ["x"]})
        return httpx.Response(404)

    settings = container.settings.model_copy(update={"litellm_master_key": SecretStr("sk-master")})
    secrets = InMemorySecretStore()
    gw = LiteLLMGateway(settings, secrets, transport=httpx.MockTransport(handler))
    u = await api.create_user("lostsecret")
    async with container.database.session() as db:
        user = await db.get(User, uuid.UUID(u["id"]))
        save_user_key(secrets, user.id, "sk-ant-test-0123456789")
        first = await gw.credential_for(db, user)
        old = (await db.scalars(select(ApiIdentity).where(ApiIdentity.user_id == user.id))).one()
        secrets.data.pop(old.secret_ref)  # e.g. the key was created by another server sharing this database
        second = await gw.credential_for(db, user)
        assert second.token == "sk-virtual-2" and second.token != first.token
        assert old.status == "REVOKED" and old.secret_ref is None
        assert deleted == [{"key_aliases": [old.key_alias]}]
        active = (await db.scalars(select(ApiIdentity).where(
            ApiIdentity.user_id == user.id, ApiIdentity.status == "ACTIVE"))).all()
        assert len(active) == 1 and active[0].id == second.identity_id


async def test_gateway_unavailable_has_no_fallback(container, api):
    def down(request):
        raise httpx.ConnectError("refused")

    settings = container.settings.model_copy(update={"litellm_master_key": SecretStr("k")})
    secrets = InMemorySecretStore()
    gw = LiteLLMGateway(settings, secrets, transport=httpx.MockTransport(down))
    u = await api.create_user("nogw")
    async with container.database.session() as db:
        user = await db.get(User, uuid.UUID(u["id"]))
        with pytest.raises(Exception) as missing:
            await gw.credential_for(db, user)
        assert getattr(missing.value, "code", "") == "ANTHROPIC_KEY_MISSING"
        save_user_key(secrets, user.id, "sk-ant-test-0123456789")
        with pytest.raises(Exception) as info:
            await gw.credential_for(db, user)
        assert getattr(info.value, "code", "") == "GATEWAY_UNAVAILABLE"
    assert (await gw.health())["reachable"] is False
