"""Authenticated HTTPS CONNECT tunnel.

The reverse proxy on port 8090 only forwards API calls. Browser MCP sign-in and
Claude's MCP requests need a tunnel that can reach the provider over HTTPS.
This listener does that, and only for signed-in desktop clients.
"""

from __future__ import annotations

import asyncio
import base64
import hmac
import ipaddress
import socket
from collections.abc import Iterable

from .config import ProxySettings

_HEADER_LIMIT = 16_384
_ALLOWED_PORTS = frozenset({443})


def parse_connect_target(target: str) -> tuple[str, int] | None:
    raw = target.strip()
    if raw.startswith("["):
        end = raw.find("]")
        if end < 0 or not raw[end + 1 :].startswith(":"):
            return None
        host = raw[1:end]
        port_text = raw[end + 2 :]
    else:
        if raw.count(":") != 1:
            return None
        host, port_text = raw.rsplit(":", 1)
    if not host or not port_text.isdigit():
        return None
    return host, int(port_text)


def proxy_credentials(header: str | None) -> tuple[str, str] | None:
    if not header:
        return None
    scheme, _, value = header.strip().partition(" ")
    if scheme.lower() != "basic" or not value:
        return None
    try:
        decoded = base64.b64decode(value, validate=True).decode("utf-8")
    except (ValueError, UnicodeDecodeError):
        return None
    username, sep, password = decoded.partition(":")
    if not sep:
        return None
    return username, password


def credentials_match(header: str | None, username: str, password: str) -> bool:
    parsed = proxy_credentials(header)
    if parsed is None:
        return False
    user_ok = hmac.compare_digest(parsed[0], username)
    pass_ok = hmac.compare_digest(parsed[1], password)
    return user_ok and pass_ok


def is_public_address(value: str) -> bool:
    try:
        address = ipaddress.ip_address(value)
    except ValueError:
        return False
    return bool(address.is_global)


async def resolve_public_address(host: str, port: int) -> str | None:
    if host.lower() in {"localhost", "localhost.localdomain"}:
        return None
    try:
        literal = ipaddress.ip_address(host)
    except ValueError:
        literal = None
    if literal is not None:
        return host if literal.is_global else None
    loop = asyncio.get_running_loop()
    try:
        infos = await loop.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except socket.gaierror:
        return None
    for info in infos:
        address = info[4][0]
        if is_public_address(address):
            return address
    return None


async def _read_headers(reader: asyncio.StreamReader) -> bytes | None:
    data = b""
    while b"\r\n\r\n" not in data:
        chunk = await reader.read(1024)
        if not chunk:
            return None
        data += chunk
        if len(data) > _HEADER_LIMIT:
            return None
    return data


def _header_map(raw: bytes) -> dict[str, str]:
    lines = raw.decode("iso-8859-1").split("\r\n")
    headers: dict[str, str] = {}
    for line in lines[1:]:
        if not line or ":" not in line:
            continue
        name, value = line.split(":", 1)
        headers[name.strip().lower()] = value.strip()
    return headers


async def _reject(writer: asyncio.StreamWriter, status: str, extra: str = "") -> None:
    payload = f"HTTP/1.1 {status}\r\nConnection: close\r\n{extra}\r\n"
    writer.write(payload.encode("ascii"))
    await writer.drain()
    writer.close()
    await writer.wait_closed()


async def _pipe(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
    try:
        while True:
            chunk = await reader.read(65_536)
            if not chunk:
                break
            writer.write(chunk)
            await writer.drain()
    except (ConnectionError, asyncio.IncompleteReadError):
        pass
    finally:
        try:
            writer.close()
            await writer.wait_closed()
        except ConnectionError:
            pass


class ConnectProxy:
    def __init__(
        self,
        settings: ProxySettings,
        *,
        allowed_ports: Iterable[int] | None = None,
        allow_private: bool = False,
    ) -> None:
        self.settings = settings
        self.allowed_ports = frozenset(allowed_ports or _ALLOWED_PORTS)
        self.allow_private = allow_private
        self._server: asyncio.AbstractServer | None = None

    async def start(self) -> None:
        self._server = await asyncio.start_server(self.handle, self.settings.host, self.settings.connect_port)

    async def stop(self) -> None:
        if self._server is None:
            return
        self._server.close()
        await self._server.wait_closed()
        self._server = None

    def _authorized(self, headers: dict[str, str], peer: str | None) -> bool:
        key = self.settings.connect_key
        if key:
            return credentials_match(headers.get("proxy-authorization"), self.settings.connect_username, key)
        return peer in {"127.0.0.1", "::1"}

    async def handle(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        peer_info = writer.get_extra_info("peername")
        peer = peer_info[0] if isinstance(peer_info, tuple) and peer_info else None
        raw = await _read_headers(reader)
        if raw is None:
            writer.close()
            await writer.wait_closed()
            return
        request_line = raw.decode("iso-8859-1").split("\r\n", 1)[0]
        parts = request_line.split()
        if len(parts) < 2 or parts[0].upper() != "CONNECT":
            await _reject(writer, "405 Method Not Allowed")
            return
        headers = _header_map(raw)
        if not self._authorized(headers, peer):
            await _reject(writer, "407 Proxy Authentication Required", "Proxy-Authenticate: Basic realm=\"lacodex\"\r\n")
            return
        target = parse_connect_target(parts[1])
        if target is None or target[1] not in self.allowed_ports:
            await _reject(writer, "403 Forbidden")
            return
        host, port = target
        address = host if self.allow_private else await resolve_public_address(host, port)
        if address is None:
            await _reject(writer, "403 Forbidden")
            return
        try:
            upstream_reader, upstream_writer = await asyncio.wait_for(
                asyncio.open_connection(address, port),
                timeout=20,
            )
        except (TimeoutError, OSError):
            await _reject(writer, "502 Bad Gateway")
            return
        writer.write(b"HTTP/1.1 200 Connection Established\r\n\r\n")
        await writer.drain()
        await asyncio.gather(_pipe(reader, upstream_writer), _pipe(upstream_reader, writer))


async def start_connect_proxy(settings: ProxySettings) -> ConnectProxy:
    proxy = ConnectProxy(settings)
    await proxy.start()
    return proxy
