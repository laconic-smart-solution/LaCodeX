"""FastAPI application factory for Laconic AI Workspace."""

from __future__ import annotations

import time
import uuid
from contextlib import asynccontextmanager

from fastapi import APIRouter, FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware

from app.api.v1 import (
    admin,
    auth,
    billing,
    desktop,
    devices,
    files,
    github,
    health,
    llm,
    ping,
    plugins,
    projects,
    pricing,
    releases,
    sessions,
    usage,
    users,
    workspaces,
    ws,
)
from app.core.config import Settings, get_settings
from app.core.container import Container
from app.core.errors import install_exception_handlers
from app.core.logging import configure_logging, request_id_var

API_DESCRIPTION = """
Backend for **Laconic AI Workspace** — browser-based AI coding powered by the official
Claude Code runtime (via the Claude Agent SDK) behind a LiteLLM gateway.

* REST under `/api/v1`, errors use one envelope: `{"error": {"code", "message", "details", "request_id"}}`.
* Real-time agent events: `WS /api/v1/agent/{session_id}?access_token=...&after_sequence=N`.
* Terminal: `WS /api/v1/terminal/{session_id}?access_token=...`.
* Auth: `Authorization: Bearer <token>`. In development obtain one from `POST /api/v1/auth/dev-token`.

See `docs/frontend-integration-guide.md` for the event contract and examples.
"""


def create_app(settings: Settings | None = None, container: Container | None = None, *,
               run_sweeper: bool = True) -> FastAPI:
    settings = settings or get_settings()
    configure_logging(settings.log_level, settings.log_json)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        c = container or Container.build(settings)
        app.state.container = c
        await c.startup(sweeper=run_sweeper)
        try:
            yield
        finally:
            await c.shutdown()

    app = FastAPI(
        title=settings.app_name,
        version="1.0.0",
        description=API_DESCRIPTION,
        lifespan=lifespan,
        openapi_url=f"{settings.api_prefix}/openapi.json",
        docs_url=f"{settings.api_prefix}/docs",
        redoc_url=f"{settings.api_prefix}/redoc",
    )
    install_exception_handlers(app)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "X-Request-ID"],
        expose_headers=["X-Request-ID"],
    )

    @app.middleware("http")
    async def request_id_middleware(request: Request, call_next):
        rid = request.headers.get("x-request-id")
        rid = rid if rid and len(rid) <= 64 and rid.replace("-", "").isalnum() else uuid.uuid4().hex
        token = request_id_var.set(rid)
        start = time.perf_counter()
        try:
            response = await call_next(request)
        finally:
            request_id_var.reset(token)
        response.headers["X-Request-ID"] = rid
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Cache-Control"] = response.headers.get("Cache-Control", "no-store")
        response.headers["Server-Timing"] = f"app;dur={(time.perf_counter() - start) * 1000:.1f}"
        return response

    api = APIRouter(prefix=settings.api_prefix)
    for module in (health, auth, users, devices, workspaces, projects, sessions, files, usage, admin, github, llm, billing, desktop, ping, plugins, pricing, releases, ws):
        api.include_router(module.router)
    app.include_router(api)
    return app
