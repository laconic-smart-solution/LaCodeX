"""Start the API reverse proxy and the HTTPS CONNECT tunnel together."""

from __future__ import annotations

import asyncio

import uvicorn

from .app import create_app
from .config import load_settings
from .connect import start_connect_proxy


async def run() -> None:
    settings = load_settings()
    connect = await start_connect_proxy(settings)
    config = uvicorn.Config(
        create_app(settings),
        host=settings.host,
        port=settings.port,
        access_log=False,
        use_colors=False,
    )
    server = uvicorn.Server(config)
    try:
        await server.serve()
    finally:
        await connect.stop()


def main() -> None:
    asyncio.run(run())


if __name__ == "__main__":
    main()
