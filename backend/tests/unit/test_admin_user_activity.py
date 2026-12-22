"""Admin user activity routes are published and limited to users:read."""

from app.main import create_app
from app.models.enums import ROLE_PERMISSIONS, Permission, RoleName


def test_admin_user_activity_routes_are_in_openapi():
    paths = create_app().openapi()["paths"]
    assert "/api/v1/admin/users/{user_id}" in paths
    assert "/api/v1/admin/users/{user_id}/activity" in paths
    assert "/api/v1/admin/users/{user_id}/payments" in paths
    assert "/api/v1/admin/users/{user_id}/payments/{reference}/receive" in paths
    assert "/api/v1/admin/users/{user_id}/projects" in paths
    assert "/api/v1/admin/users/{user_id}/sessions" in paths
    assert "/api/v1/admin/users/{user_id}/sessions/{session_id}" in paths
    assert "/api/v1/admin/users/{user_id}/sessions/{session_id}/events" in paths
    events = paths["/api/v1/admin/users/{user_id}/sessions/{session_id}/events"]["get"]
    assert events["summary"] == "Read-only chat history for a user's session"


def test_only_admin_roles_can_read_users():
    assert Permission.USERS_READ in ROLE_PERMISSIONS[RoleName.SUPER_ADMIN]
    assert Permission.USERS_READ in ROLE_PERMISSIONS[RoleName.INFRA_ADMIN]
    assert Permission.USERS_READ in ROLE_PERMISSIONS[RoleName.AUDITOR]
    assert Permission.USERS_READ not in ROLE_PERMISSIONS[RoleName.DEVELOPER]
