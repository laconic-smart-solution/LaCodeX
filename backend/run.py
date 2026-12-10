"""Start the API server.

On Windows the Claude Agent SDK and the terminal service start subprocesses
with asyncio, which requires the Proactor event loop. Running uvicorn through
this script guarantees that loop (``--reload`` would otherwise run the app
in a subprocess with a Selector loop on some uvicorn versions).
"""

from __future__ import annotations

import asyncio
import sys

import uvicorn

from app.core.config import get_settings


def main() -> None:
    settings = get_settings()
    if sys.platform == "win32" and sys.version_info < (3, 14):
        asyncio.set_event_loop_policy(asyncio.WindowsProactorEventLoopPolicy())
    config = uvicorn.Config(
        "app.main:create_app",
        factory=True,
        host=settings.host,
        port=settings.port,
        loop="asyncio",
        ws="websockets-sansio",
        # Keep the real TCP peer in scope["client"]: trusted-header SSO auth must
        # verify the request came from Apache. The forwarded client IP is read
        # explicitly (and only from trusted proxies) for audit logging.
        proxy_headers=False,
        log_config=None,
        timeout_graceful_shutdown=20,
    )
    uvicorn.Server(config).run()


if __name__ == "__main__":
    main()
