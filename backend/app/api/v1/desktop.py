"""Desktop installer list and download. The browser talks only to this API."""

from __future__ import annotations

from fastapi import APIRouter
from fastapi.responses import StreamingResponse

from app.api.deps import ContainerDep, CurrentUser
from app.desktop.installers import InstallerClient, attachment_headers, iter_download, response_content_length
from app.schemas.common import ERROR_RESPONSES

router = APIRouter(prefix="/desktop", tags=["desktop"], responses=ERROR_RESPONSES)


@router.get("/mcp-proxy", summary="HTTPS tunnel used by desktop MCP sign-in")
async def desktop_mcp_proxy(_: CurrentUser, container: ContainerDep) -> dict:
    url = container.settings.mcp_connect_proxy_url.strip()
    password = container.settings.mcp_connect_proxy_password.get_secret_value()
    if not url or not password:
        return {"enabled": False}
    return {
        "enabled": True,
        "url": url.rstrip("/"),
        "username": container.settings.mcp_connect_proxy_username,
        "password": password,
    }


@router.get("/google-mcp", summary="Google OAuth client used by desktop Workspace connectors")
async def desktop_google_mcp(_: CurrentUser, container: ContainerDep) -> dict:
    client_id = container.settings.google_mcp_client_id.strip()
    client_secret = container.settings.google_mcp_client_secret.get_secret_value()
    port = container.settings.google_mcp_callback_port
    if not client_id or not client_secret or port < 1024 or port > 65535:
        return {"enabled": False}
    return {
        "enabled": True,
        "client_id": client_id,
        "client_secret": client_secret,
        "callback_port": port,
        "redirect_uri": f"http://localhost:{port}/callback",
    }


@router.get("/installers", summary="List desktop installers")
async def list_desktop_installers(_: CurrentUser, container: ContainerDep) -> dict:
    client = InstallerClient(container.settings.file_service_base_url)
    return {"files": await client.list_installers()}


@router.get("/installers/download", summary="Download a desktop installer")
async def download_desktop_installer(
    relativePath: str, _: CurrentUser, container: ContainerDep
) -> StreamingResponse:
    client = InstallerClient(container.settings.file_service_base_url)
    response, http, filename = await client.open_download(relativePath)
    return StreamingResponse(
        iter_download(response, http),
        media_type="application/octet-stream",
        headers=attachment_headers(filename, response_content_length(response.headers)),
    )
