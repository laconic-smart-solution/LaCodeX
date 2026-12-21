from __future__ import annotations

import shutil

from fastapi import APIRouter
from fastapi.responses import JSONResponse
from sqlalchemy import text

from app.api.deps import ContainerDep

router = APIRouter(tags=["health"])


@router.get("/health/live", summary="Liveness probe")
async def live() -> dict:
    return {"status": "ok"}


@router.get("/health/ready", summary="Readiness: PostgreSQL, Redis, AI gateway, Claude Code runtime")
async def ready(container: ContainerDep) -> JSONResponse:
    checks: dict[str, dict] = {}
    try:
        async with container.database.session() as db:
            probe = "select 1 from dual" if container.settings.db_type == "oracle" else "select 1"
            await db.execute(text(probe))
        checks["database"] = {"ok": True, "type": container.settings.db_type}
        checks["postgres"] = checks["database"]
    except Exception as exc:
        checks["database"] = {"ok": False, "type": container.settings.db_type, "error": type(exc).__name__}
        checks["postgres"] = checks["database"]
    try:
        checks["redis"] = {"ok": await container.broker.ping()}
    except Exception as exc:
        checks["redis"] = {"ok": False, "error": type(exc).__name__}
    gw = await container.gateway.health()
    checks["gateway"] = {"ok": bool(gw.get("reachable")), **gw}
    cli = container.settings.claude_cli_path
    try:
        import claude_agent_sdk
        from claude_agent_sdk._internal.transport.subprocess_cli import SubprocessCLITransport  # noqa: F401

        bundled = (claude_agent_sdk.__file__ and __import__("pathlib").Path(claude_agent_sdk.__file__).parent
                   / "_bundled").exists()
        checks["claude_runtime"] = {"ok": bool(cli and shutil.which(cli)) or bundled,
                                    "sdk_version": claude_agent_sdk.__version__}
    except Exception as exc:
        checks["claude_runtime"] = {"ok": False, "error": type(exc).__name__}
    checks["runtime"] = {"ok": True, "provider": container.runtime.name,
                         "isolation_level": container.runtime.isolation_level,
                         "execution_allowed": not container.settings.runtime_require_isolation
                         or container.runtime.isolation_level == "isolated"}
    required = ("database", "redis")
    ok = all(checks[k]["ok"] for k in required)
    return JSONResponse({"status": "ready" if ok else "degraded", "checks": checks}, status_code=200 if ok else 503)
