"""Admin read access to another user's projects, sessions, cost, and chat."""

import pytest

pytestmark = pytest.mark.integration


async def test_admin_can_read_a_users_projects_sessions_and_chat(client, api):
    admin = await api.create_user("activityadmin", roles=["SUPER_ADMIN"])
    owner = await api.create_user("activityowner")
    other = await api.create_user("activityother")
    project = await api.project(owner, "Owner Project")
    created = await client.post(
        "/sessions",
        json={"project_id": project["id"], "title": "Owner chat"},
        headers=owner["headers"],
    )
    assert created.status_code == 201, created.text
    session = created.json()

    denied = await client.get(f"/admin/users/{owner['id']}/sessions", headers=owner["headers"])
    assert denied.status_code == 403

    detail = await client.get(f"/admin/users/{owner['id']}", headers=admin["headers"])
    assert detail.status_code == 200
    assert detail.json()["username"] == "activityowner"

    activity = await client.get(f"/admin/users/{owner['id']}/activity", headers=admin["headers"])
    assert activity.status_code == 200
    assert activity.json()["project_count"] == 1
    assert activity.json()["session_count"] == 1

    projects = await client.get(f"/admin/users/{owner['id']}/projects", headers=admin["headers"])
    assert projects.status_code == 200
    assert projects.json()["items"][0]["name"] == "Owner Project"

    sessions = await client.get(f"/admin/users/{owner['id']}/sessions", headers=admin["headers"])
    assert sessions.status_code == 200
    assert sessions.json()["items"][0]["id"] == session["id"]
    assert "estimated_cost_usd" in sessions.json()["items"][0]

    chat = await client.get(
        f"/admin/users/{owner['id']}/sessions/{session['id']}/events",
        headers=admin["headers"],
    )
    assert chat.status_code == 200
    assert isinstance(chat.json(), list)

    wrong_owner = await client.get(
        f"/admin/users/{other['id']}/sessions/{session['id']}/events",
        headers=admin["headers"],
    )
    assert wrong_owner.status_code == 404
