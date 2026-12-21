"""Desktop installer list and download. The browser talks only to this API."""

from __future__ import annotations

from fastapi import APIRouter
from fastapi.responses import StreamingResponse

from app.api.deps import ContainerDep, CurrentUser
from app.desktop.installers import InstallerClient, attachment_headers, iter_download, response_content_length
from app.schemas.common import ERROR_RESPONSES

router = APIRouter(prefix="/desktop", tags=["desktop"], responses=ERROR_RESPONSES)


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
