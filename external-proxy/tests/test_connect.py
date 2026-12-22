from __future__ import annotations

import asyncio
import base64

import pytest
from proxy_service.config import ProxySettings
from proxy_service.connect import ConnectProxy, parse_connect_target


def _settings(port: int, key: str | None) -> ProxySettings:
    return ProxySettings(host="127.0.0.1", port=8090, connect_port=port, connect_key=key)


async def _echo(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
    data = await reader.read(1024)
    writer.write(data)
    await writer.drain()
    writer.close()
    await writer.wait_closed()


@pytest.mark.asyncio
async def test_connect_requires_proxy_auth_and_tunnels_bytes():
    echo = await asyncio.start_server(_echo, "127.0.0.1", 0)
    echo_port = echo.sockets[0].getsockname()[1]
    proxy = ConnectProxy(_settings(0, "secret"), allowed_ports={echo_port}, allow_private=True)
    proxy.settings.connect_port = 0
    await proxy.start()
    assert proxy._server is not None
    proxy_port = proxy._server.sockets[0].getsockname()[1]

    reader, writer = await asyncio.open_connection("127.0.0.1", proxy_port)
    writer.write(f"CONNECT 127.0.0.1:{echo_port} HTTP/1.1\r\nHost: 127.0.0.1:{echo_port}\r\n\r\n".encode())
    await writer.drain()
    denied = await reader.read(1024)
    assert b"407" in denied
    writer.close()
    await writer.wait_closed()

    token = base64.b64encode(b"lacodex:secret").decode()
    reader, writer = await asyncio.open_connection("127.0.0.1", proxy_port)
    writer.write(
        (
            f"CONNECT 127.0.0.1:{echo_port} HTTP/1.1\r\n"
            f"Host: 127.0.0.1:{echo_port}\r\n"
            f"Proxy-Authorization: Basic {token}\r\n\r\n"
        ).encode()
    )
    await writer.drain()
    established = await reader.readuntil(b"\r\n\r\n")
    assert b"200" in established
    writer.write(b"ping")
    await writer.drain()
    assert await reader.read(4) == b"ping"
    writer.close()
    await writer.wait_closed()

    await proxy.stop()
    echo.close()
    await echo.wait_closed()


def test_connect_target_parser():
    assert parse_connect_target("vercel.com:443") == ("vercel.com", 443)
    assert parse_connect_target("[::1]:443") == ("::1", 443)
    assert parse_connect_target("vercel.com") is None
