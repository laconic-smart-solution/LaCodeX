"""Read desktop installers from file-service and stream one file back to the browser."""

from __future__ import annotations

from collections.abc import AsyncIterator

import httpx

from app.core.errors import NotFoundError, ServiceUnavailableError, ValidationFailedError

INSTALLER_ROOT = "lacodex/desktop/"
_EXTENSIONS = (".dmg", ".zip", ".exe", ".appimage", ".deb")


def safe_installer_path(relative_path: str) -> str:
    cleaned = relative_path.replace("\\", "/").strip().lstrip("/")
    parts = [part for part in cleaned.split("/") if part]
    if not parts or any(part in {".", ".."} for part in parts):
        raise ValidationFailedError("Invalid installer path")
    cleaned = "/".join(parts)
    if not cleaned.startswith(INSTALLER_ROOT):
        raise ValidationFailedError("Invalid installer path")
    name = parts[-1].lower()
    if not name.endswith(_EXTENSIONS):
        raise ValidationFailedError("Invalid installer path")
    return cleaned


def attachment_headers(filename: str, content_length: int | None) -> dict[str, str]:
    headers = {"Content-Disposition": f'attachment; filename="{filename}"'}
    if content_length is not None and content_length >= 0:
        headers["Content-Length"] = str(content_length)
    return headers


def response_content_length(headers: object) -> int | None:
    raw = headers.get("content-length") if hasattr(headers, "get") else None
    try:
        size = int(raw)
    except (TypeError, ValueError):
        return None
    return size if size >= 0 else None


def installer_rows(payload: object) -> list[dict]:
    data = payload.get("data") if isinstance(payload, dict) else None
    files = data.get("files") if isinstance(data, dict) else None
    rows: list[dict] = []
    if not isinstance(files, list):
        return rows
    for item in files:
        if not isinstance(item, dict):
            continue
        try:
            path = safe_installer_path(str(item.get("relativePath") or ""))
        except ValidationFailedError:
            continue
        try:
            size = int(item.get("size") or 0)
        except (TypeError, ValueError):
            size = 0
        rows.append({
            "originalFileName": str(item.get("originalFileName") or path.rsplit("/", 1)[-1]),
            "relativePath": path,
            "size": size,
            "modifiedAt": item.get("modifiedAt"),
        })
    return rows


class InstallerClient:
    def __init__(self, base_url: str, *, transport: httpx.AsyncBaseTransport | None = None) -> None:
        self.base_url = base_url.rstrip("/")
        self._transport = transport

    def _client(self) -> httpx.AsyncClient:
        return httpx.AsyncClient(transport=self._transport, timeout=httpx.Timeout(30.0, read=600.0))

    async def list_installers(self) -> list[dict]:
        try:
            async with self._client() as client:
                response = await client.get(f"{self.base_url}/api/file/v1/installers")
        except httpx.HTTPError as exc:
            raise ServiceUnavailableError("The download list could not be loaded.") from exc
        if response.status_code != 200:
            raise ServiceUnavailableError("The download list could not be loaded.")
        return installer_rows(response.json())

    async def open_download(self, relative_path: str) -> tuple[httpx.Response, httpx.AsyncClient, str]:
        path = safe_installer_path(relative_path)
        client = self._client()
        try:
            response = await client.send(
                client.build_request(
                    "GET",
                    f"{self.base_url}/api/file/v1/installers/download",
                    params={"relativePath": path},
                ),
                stream=True,
            )
        except httpx.HTTPError as exc:
            await client.aclose()
            raise ServiceUnavailableError("The installer could not be downloaded.") from exc
        if response.status_code == 404:
            await response.aclose()
            await client.aclose()
            raise NotFoundError("Installer not found")
        if response.status_code != 200:
            await response.aclose()
            await client.aclose()
            raise ServiceUnavailableError("The installer could not be downloaded.")
        return response, client, path.rsplit("/", 1)[-1]


async def iter_download(response: httpx.Response, client: httpx.AsyncClient) -> AsyncIterator[bytes]:
    try:
        async for chunk in response.aiter_bytes():
            yield chunk
    finally:
        await response.aclose()
        await client.aclose()
