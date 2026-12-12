"""Users, RBAC, workspace provisioning, projects and cross-user isolation (real PostgreSQL)."""

import pytest
from sqlalchemy import func, select

from app.models import AuditLog, Workspace

pytestmark = pytest.mark.integration


async def test_health(client):
    r = await client.get("/health/live")
    assert r.json() == {"status": "ok"}
    r = await client.get("/health/ready")
    assert r.status_code == 200
    assert r.json()["checks"]["postgres"]["ok"] is True


async def test_authentication_required(client):
    r = await client.get("/users/me")
    assert r.status_code == 401
    body = r.json()["error"]
    assert body["code"] == "UNAUTHENTICATED" and "request_id" in body
    r = await client.get("/users/me", headers={"Authorization": "Bearer forged.token"})
    assert r.status_code == 401


async def test_dev_token_login_and_me(client, api):
    alice = await api.create_user("alice")
    login = {"username": "alice", "password": "test-pass-1"}
    # No password set yet: nobody can sign in as this user.
    assert (await client.post("/auth/dev-token", json=login)).status_code == 401
    await api.set_password(alice, "test-pass-1")
    assert (await client.post("/auth/dev-token", json={"username": "alice"})).status_code == 422
    wrong = await client.post("/auth/dev-token", json={**login, "password": "test-pass-2"})
    assert wrong.status_code == 401
    r = await client.post("/auth/dev-token", json=login)
    assert r.status_code == 200
    token = r.json()["access_token"]
    me = await client.get("/users/me", headers={"Authorization": f"Bearer {token}"})
    assert me.status_code == 200
    data = me.json()
    assert (
        data["username"] == "alice"
        and data["roles"] == ["DEVELOPER"]
        and data["permissions"] == ["coding:use", "local:sessions"]
    )
    unknown = await client.post("/auth/dev-token", json={**login, "username": "nobody"})
    assert unknown.status_code == 401
    assert unknown.json()["error"]["message"] == wrong.json()["error"]["message"]


async def test_change_and_reset_password(client, api):
    dev = await api.create_user("dev1")
    infra = await api.create_user("infra", roles=["INFRA_ADMIN"])
    boss = await api.create_user("boss", roles=["SUPER_ADMIN"])
    await api.set_password(dev, "start-1")

    async def can_login(password: str) -> bool:
        r = await client.post("/auth/dev-token", json={"username": "dev1", "password": password})
        return r.status_code == 200

    async def change(current: str, new: str) -> int:
        body = {"current_password": current, "new_password": new}
        return (await client.post("/users/me/password", json=body, headers=dev["headers"])).status_code

    assert await change("nope-nope", "brand-new-pass") == 422
    assert await change("start-1", "short") == 422
    assert await change("start-1", "brand-new-pass") == 204
    assert await can_login("brand-new-pass") and not await can_login("start-1")

    path = f"/users/{dev['id']}/password"
    assert (await client.put(path, json={"password": "reset-pass"}, headers=dev["headers"])).status_code == 403
    assert (await client.put(path, json={"password": "reset-pass"}, headers=infra["headers"])).status_code == 403
    assert (await client.put(path, json={"password": "reset-pass"}, headers=boss["headers"])).status_code == 204
    assert await can_login("reset-pass")


async def test_own_claude_api_key_is_write_only(client, api, container):
    dev = await api.create_user("keyowner")
    other = await api.create_user("other")
    path, key = "/users/me/anthropic-key", "sk-ant-test-0123456789-WXYZ"
    assert (await client.get(path, headers=dev["headers"])).json() == {"configured": False, "hint": None}
    bad = await client.put(path, json={"api_key": "not-a-key-but-long-enough"}, headers=dev["headers"])
    assert bad.status_code == 422 and "not-a-key" not in bad.text
    r = await client.put(path, json={"api_key": f"  {key} "}, headers=dev["headers"])
    assert r.status_code == 200 and r.json() == {"configured": True, "hint": "WXYZ"} and key not in r.text
    assert container.secrets.get(f"secret://anthropic/user-{dev['id']}") == key
    assert (await client.get(path, headers=other["headers"])).json()["configured"] is False
    assert key not in (await client.get("/users/me", headers=dev["headers"])).text
    assert (await client.delete(path, headers=dev["headers"])).json()["configured"] is False


async def test_user_creation_provisions_workspace(client, api, container):
    admin = await api.create_user("root", roles=["SUPER_ADMIN"])
    r = await client.post("/departments", json={"code": "ENG", "name": "Engineering"}, headers=admin["headers"])
    assert r.status_code == 201
    r = await client.post("/users", headers=admin["headers"], json={
        "employee_id": "E100", "username": "bob", "email": "Bob@Example.com", "display_name": "Bob",
        "department_code": "ENG", "roles": ["DEVELOPER"]})
    assert r.status_code == 201, r.text
    bob = r.json()
    assert bob["email"] == "bob@example.com" and bob["department"]["code"] == "ENG"
    async with container.database.session() as db:
        ws = await db.scalar(select(Workspace).where(Workspace.owner_id == bob["id"]))
        assert ws.status == "STOPPED" and ws.slug == "dev-bob"
        audits = await db.scalar(select(func.count()).select_from(AuditLog).where(
            AuditLog.action.in_(["user.create", "workspace.create"])))
        assert audits >= 2
    layout = container.runtime.layout("dev-bob")
    for d in ("projects", "sessions", "config", ".claude"):
        assert (layout.root / d).is_dir()
    dup = await client.post("/users", headers=admin["headers"], json={
        "employee_id": "E101", "username": "bob2", "email": "BOB@example.com", "display_name": "Dup"})
    assert dup.status_code == 409


async def test_rbac(client, api):
    dev = await api.create_user("dev1")
    auditor = await api.create_user("aud", roles=["AUDITOR"])
    infra = await api.create_user("infra", roles=["INFRA_ADMIN"])
    payload = {"employee_id": "X1", "username": "x1", "email": "x1@example.com", "display_name": "X"}
    assert (await client.get("/users", headers=dev["headers"])).status_code == 403
    assert (await client.post("/users", json=payload, headers=dev["headers"])).status_code == 403
    assert (await client.get("/users", headers=auditor["headers"])).status_code == 200
    assert (await client.post("/users", json=payload, headers=auditor["headers"])).status_code == 403
    assert (await client.get("/admin/dashboard", headers=dev["headers"])).status_code == 403
    assert (await client.get("/admin/dashboard", headers=infra["headers"])).status_code == 200
    assert (await client.get("/admin/audit-logs", headers=auditor["headers"])).status_code == 200
    assert (await client.get("/admin/audit-logs", headers=infra["headers"])).status_code == 403
    # A developer can see themself but not others.
    assert (await client.get(f"/users/{dev['id']}", headers=dev["headers"])).status_code == 200
    assert (await client.get(f"/users/{auditor['id']}", headers=dev["headers"])).status_code == 404


async def test_deactivated_user_is_locked_out(client, api):
    admin = await api.create_user("adm", roles=["SUPER_ADMIN"])
    dev = await api.create_user("leaver")
    r = await client.patch(f"/users/{dev['id']}", json={"is_active": False}, headers=admin["headers"])
    assert r.status_code == 200 and r.json()["is_active"] is False
    assert (await client.get("/users/me", headers=dev["headers"])).status_code == 401
    own = await client.patch(f"/users/{admin['id']}", json={"is_active": False}, headers=admin["headers"])
    assert own.status_code == 422


async def test_workspace_lifecycle(client, api):
    dev = await api.create_user("wsuser")
    r = await client.get("/workspaces/me", headers=dev["headers"])
    assert r.status_code == 200 and r.json()["status"] == "STOPPED"
    assert (await client.post("/workspaces/me/start", headers=dev["headers"])).json()["status"] == "RUNNING"
    status = (await client.get("/workspaces/me/status", headers=dev["headers"])).json()
    assert status["storage_quota_bytes"] > 0 and status["isolation_level"] in ("process", "none")
    assert (await client.post("/workspaces/me/stop", headers=dev["headers"])).json()["status"] == "STOPPED"
    backup = await client.post("/workspaces/me/backups", headers=dev["headers"])
    assert backup.status_code == 201 and backup.json()["file_name"].endswith(".zip")
    assert len((await client.get("/workspaces/me/backups", headers=dev["headers"])).json()) == 1


async def test_projects_crud_and_isolation(client, api, container):
    alice = await api.create_user("alicep")
    mallory = await api.create_user("mallory")
    p = await api.project(alice, "My Service")
    assert p["slug"] == "my-service"
    pid = p["id"]
    assert (await client.get(f"/projects/{pid}", headers=alice["headers"])).status_code == 200
    # Another developer gets 404 (no existence leak) for read/update/delete.
    assert (await client.get(f"/projects/{pid}", headers=mallory["headers"])).status_code == 404
    assert (await client.patch(f"/projects/{pid}", json={"name": "x"}, headers=mallory["headers"])).status_code == 404
    assert (await client.delete(f"/projects/{pid}", headers=mallory["headers"])).status_code == 404
    assert (await client.get("/projects", headers=mallory["headers"])).json()["total"] == 0
    r = await client.patch(f"/projects/{pid}", json={"instructions": "Use pytest."}, headers=alice["headers"])
    assert r.json()["instructions"] == "Use pytest."
    project_dir = container.runtime.layout("dev-alicep").projects / "my-service"
    assert project_dir.is_dir()
    assert (await client.delete(f"/projects/{pid}", headers=alice["headers"])).status_code == 204
    assert not project_dir.exists()
    trash = container.runtime.layout("dev-alicep").trash
    assert any(x.name.startswith("my-service-") for x in trash.iterdir())


async def test_admin_quota_update(client, api):
    infra = await api.create_user("ops", roles=["INFRA_ADMIN"])
    dev = await api.create_user("quota")
    ws = (await client.get("/workspaces/me", headers=dev["headers"])).json()
    r = await client.patch(f"/admin/workspaces/{ws['id']}", json={"storage_quota_mb": 1}, headers=infra["headers"])
    assert r.status_code == 200 and r.json()["storage_quota_mb"] == 1
    p = await api.project(dev)
    big = "x" * (2 * 1024 * 1024)
    w = await client.put("/files/content", json={"project_id": p["id"], "path": "big.txt", "content": big},
                         headers=dev["headers"])
    assert w.status_code == 429 and w.json()["error"]["code"] == "QUOTA_EXCEEDED"


async def test_developer_self_registration_and_admin_approval(client, api):
    admin = await api.create_user("regadmin", roles=["SUPER_ADMIN"])

    # Cannot pass roles or claude_access_eligible during self-registration
    bad = await client.post(
        "/auth/register",
        json={
            "username": "sneaky",
            "email": "sneaky@example.com",
            "display_name": "Sneaky",
            "password": "password1234",
            "roles": ["SUPER_ADMIN"],
        },
    )
    assert bad.status_code == 422

    # Valid developer registration creates DEVELOPER with claude_access_eligible=PENDING
    r = await client.post(
        "/auth/register",
        json={
            "username": "newdev",
            "email": "NewDev@Example.com",
            "display_name": "New Developer",
            "password": "password1234",
        },
    )
    assert r.status_code == 201, r.text
    token = r.json()["access_token"]
    me = (await client.get("/users/me", headers={"Authorization": f"Bearer {token}"})).json()
    assert me["username"] == "newdev"
    assert me["roles"] == ["DEVELOPER"]
    assert me["claude_access_eligible"] == "PENDING"
    assert me["is_active"] is True

    # Duplicate registration fails with 409
    dup = await client.post(
        "/auth/register",
        json={
            "username": "newdev",
            "email": "other@example.com",
            "display_name": "Dup",
            "password": "password1234",
        },
    )
    assert dup.status_code == 409

    # Admin approves Claude access
    approved = await client.patch(
        f"/users/{me['id']}",
        headers=admin["headers"],
        json={"claude_access_eligible": "APPROVED", "claude_eligibility_note": "Approved by admin"},
    )
    assert approved.status_code == 200
    assert approved.json()["claude_access_eligible"] == "APPROVED"
