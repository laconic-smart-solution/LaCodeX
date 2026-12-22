"""Fetch a plugin icon so the Plugins page can show it under the app's image policy."""

from __future__ import annotations

import asyncio
import ipaddress
import socket
from urllib.parse import urljoin, urlparse

import httpx

from app.core.errors import NotFoundError, ValidationFailedError

_MAX_BYTES = 512 * 1024
_MAX_REDIRECTS = 3
_IMAGE_TYPES = {
    "image/png",
    "image/jpeg",
    "image/gif",
    "image/webp",
    "image/svg+xml",
    "image/x-icon",
    "image/vnd.microsoft.icon",
}


def clean_icon_url(value: str | None) -> str:
    if not isinstance(value, str) or not value.strip() or len(value) > 2000:
        raise ValidationFailedError("That plugin icon address is not valid.")
    parsed = urlparse(value.strip())
    if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password:
        raise ValidationFailedError("That plugin icon address is not valid.")
    if parsed.port not in (None, 443):
        raise ValidationFailedError("That plugin icon address is not valid.")
    host = parsed.hostname.lower()
    if host == "localhost" or host.endswith(".localhost") or host.endswith(".local"):
        raise ValidationFailedError("That plugin icon address is not valid.")
    return value.strip()


def _public_ip(address: str) -> bool:
    try:
        ip = ipaddress.ip_address(address)
    except ValueError:
        return False
    return bool(ip.is_global)


async def assert_public_host(hostname: str) -> None:
    try:
        infos = await asyncio.to_thread(socket.getaddrinfo, hostname, 443, type=socket.SOCK_STREAM)
    except socket.gaierror as exc:
        raise NotFoundError("That plugin icon could not be loaded.") from exc
    addresses = {item[4][0] for item in infos if item[4]}
    if not addresses or any(not _public_ip(address) for address in addresses):
        raise ValidationFailedError("That plugin icon address is not valid.")


def image_media_type(value: str | None) -> str | None:
    if not value:
        return None
    media = value.split(";", 1)[0].strip().lower()
    if media in _IMAGE_TYPES:
        return media
    return None


async def fetch_plugin_icon(
    url: str,
    *,
    transport: httpx.AsyncBaseTransport | None = None,
    resolve_host: bool = True,
) -> tuple[bytes, str]:
    current = clean_icon_url(url)
    async with httpx.AsyncClient(transport=transport, timeout=httpx.Timeout(10.0), follow_redirects=False) as client:
        for _ in range(_MAX_REDIRECTS + 1):
            parsed = urlparse(current)
            if resolve_host and parsed.hostname:
                await assert_public_host(parsed.hostname)
            try:
                response = await client.get(current, headers={"Accept": "image/*"})
            except httpx.HTTPError as exc:
                raise NotFoundError("That plugin icon could not be loaded.") from exc
            if response.status_code in {301, 302, 303, 307, 308}:
                location = response.headers.get("location")
                if not location:
                    raise NotFoundError("That plugin icon could not be loaded.")
                current = clean_icon_url(urljoin(current, location))
                continue
            if response.status_code != 200:
                raise NotFoundError("That plugin icon could not be loaded.")
            media = image_media_type(response.headers.get("content-type"))
            body = response.content
            if media is None or not body or len(body) > _MAX_BYTES:
                raise NotFoundError("That plugin icon could not be loaded.")
            return body, media
    raise NotFoundError("That plugin icon could not be loaded.")
