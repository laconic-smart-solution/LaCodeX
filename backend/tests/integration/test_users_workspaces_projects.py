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
    await api.create_user("alice")
    r = await client.post("/auth/dev-token", json={"username": "alice"})
    assert r.status_code == 200
    token = r.json()["access_token"]
    me = await client.get("/users/me", headers={"Authorization": f"Bearer {token}"})
    assert me.status_code == 200
    data = me.json()
    assert data["username"] == "alice" and data["roles"] == ["DEVELOPER"] and data["permissions"] == ["coding:use"]
    assert (await client.post("/auth/dev-token", json={"username": "nobody"})).status_code == 401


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
