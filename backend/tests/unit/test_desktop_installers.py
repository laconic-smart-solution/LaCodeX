import httpx
import pytest

from app.core.errors import ServiceUnavailableError, ValidationFailedError
from app.desktop.installers import InstallerClient, attachment_headers, response_content_length, safe_installer_path


def test_download_headers_keep_the_full_file_length():
    assert attachment_headers("Laconic.exe", 247248167) == {
        "Content-Disposition": 'attachment; filename="Laconic.exe"',
        "Content-Length": "247248167",
    }
    assert "Content-Length" not in attachment_headers("Laconic.exe", None)
    assert response_content_length({"content-length": "12"}) == 12
    assert response_content_length({"content-length": "nope"}) is None


def test_installer_path_stays_inside_the_desktop_folder():
    assert safe_installer_path("lacodex/desktop/9/Laconic.exe") == "lacodex/desktop/9/Laconic.exe"
    with pytest.raises(ValidationFailedError):
        safe_installer_path("../secret.env")
    with pytest.raises(ValidationFailedError):
        safe_installer_path("lacodex/desktop/9/notes.txt")


@pytest.mark.asyncio
async def test_list_keeps_only_installer_files():
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/api/file/v1/installers"
        return httpx.Response(200, json={
            "success": True,
            "data": {
                "files": [
                    {
                        "originalFileName": "Laconic.exe",
                        "relativePath": "lacodex/desktop/12/Laconic.exe",
                        "size": 10,
                        "modifiedAt": "2026-12-18T09:00:00Z",
                    },
                    {"originalFileName": "notes.txt", "relativePath": "other/notes.txt", "size": 1},
                ]
            },
        })

    client = InstallerClient("https://files.example", transport=httpx.MockTransport(handler))
    rows = await client.list_installers()
    assert rows == [{
        "originalFileName": "Laconic.exe",
        "relativePath": "lacodex/desktop/12/Laconic.exe",
        "size": 10,
        "modifiedAt": "2026-12-18T09:00:00Z",
    }]


@pytest.mark.asyncio
async def test_list_reports_when_the_file_server_is_down():
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(404, text="not found")

    client = InstallerClient("https://files.example", transport=httpx.MockTransport(handler))
    with pytest.raises(ServiceUnavailableError):
        await client.list_installers()
