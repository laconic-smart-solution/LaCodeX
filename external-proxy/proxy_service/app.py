from __future__ import annotations

import hmac
import time
from collections import defaultdict, deque
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any

import httpx
from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.responses import JSONResponse, StreamingResponse

from .config import AppConfig, ProxySettings, UpstreamConfig, load_registry, load_settings, redact_secrets
from .logger import build_proxy_logger, format_call_log
from .stats_store import StatsStore

# Headers stripped before forwarding upstream or returning downstream
_HOP_BY_HOP = {
    "connection",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "te",
    "trailers",
    "transfer-encoding",
    "upgrade",
    "host",
    "content-length",
    "x-proxy-app",
    "x-proxy-key",
    "x-proxy-upstream",
}


class SlidingRateLimiter:
    def __init__(self) -> None:
        self._hits: dict[str, deque[float]] = defaultdict(deque)

    def check(self, key: str, limit_per_minute: int) -> bool:
        now = time.monotonic()
        window_start = now - 60.0
        q = self._hits[key]
        while q and q[0] < window_start:
            q.popleft()
        if len(q) >= limit_per_minute:
            return False
        q.append(now)
        return True


def _verify_admin(request: Request, settings: ProxySettings) -> None:
    if not settings.admin_key:
        return
    supplied = request.headers.get("x-proxy-admin-key", "").strip()
    if not supplied or not hmac.compare_digest(supplied, settings.admin_key):
        raise HTTPException(status_code=401, detail="Invalid or missing X-Proxy-Admin-Key")


def _verify_app_auth(request: Request, app_cfg: AppConfig) -> None:
    if not app_cfg.enabled:
        raise HTTPException(status_code=403, detail=f"App '{app_cfg.name}' is disabled")
    expected = app_cfg.expected_proxy_key()
    if expected:
        supplied = request.headers.get("x-proxy-key", "").strip()
        if not supplied or not hmac.compare_digest(supplied, expected):
            raise HTTPException(status_code=401, detail="Invalid or missing X-Proxy-Key")


def _resolve_upstream(
    app_cfg: AppConfig,
    requested_upstream: str | None,
    upstreams: dict[str, UpstreamConfig],
) -> UpstreamConfig:
    target_name = (requested_upstream or app_cfg.default_upstream).strip().lower()
    if target_name not in app_cfg.allowed_upstreams:
        raise HTTPException(
            status_code=403,
            detail=f"App '{app_cfg.name}' is not allowed to call upstream '{target_name}'",
        )
    upstream = upstreams.get(target_name)
    if upstream is None:
        raise HTTPException(status_code=404, detail=f"Unknown upstream '{target_name}'")
    return upstream


def _forward_headers(request: Request) -> dict[str, str]:
    out: dict[str, str] = {}
    for k, v in request.headers.items():
        if k.lower() in _HOP_BY_HOP:
            continue
        out[k] = v
    return out


def _response_headers(upstream_headers: httpx.Headers, app_name: str, call_num: int, today_num: int) -> dict[str, str]:
    out: dict[str, str] = {}
    for k, v in upstream_headers.items():
        lk = k.lower()
        if lk in _HOP_BY_HOP or lk == "content-encoding":
            continue
        out[k] = v
    out["X-Proxy-App"] = app_name
    out["X-Proxy-App-Call-Count"] = str(call_num)
    out["X-Proxy-App-Today-Count"] = str(today_num)
    return out


def create_app(
    settings: ProxySettings | None = None,
    *,
    http_client: httpx.AsyncClient | None = None,
) -> FastAPI:
    cfg = settings or load_settings()
    started_at = time.monotonic()
    stats = StatsStore(cfg.db_path)
    call_logger = build_proxy_logger(cfg.log_dir, logger_name=f"external_proxy.{id(cfg)}")
    rate_limiter = SlidingRateLimiter()
    owns_client = http_client is None

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        client = http_client or httpx.AsyncClient(
            timeout=httpx.Timeout(
                connect=30.0,
                read=cfg.default_timeout_seconds,
                write=60.0,
                pool=30.0,
            ),
            limits=httpx.Limits(max_connections=200, max_keepalive_connections=50),
            follow_redirects=False,
        )
        app.state.http_client = client
        app.state.settings = cfg
        app.state.stats = stats
        app.state.call_logger = call_logger
        call_logger.info(
            "External Proxy started on %s:%s | Registered apps: %s | Upstreams: %s",
            cfg.host,
            cfg.port,
            ", ".join(sorted(cfg.apps.keys())) or "(none)",
            ", ".join(sorted(cfg.upstreams.keys())) or "(none)",
        )
        try:
            yield
        finally:
            if owns_client:
                await client.aclose()
            stats.close()

    app = FastAPI(
        title="Laconic External Multi-App Proxy",
        version="1.0.0",
        lifespan=lifespan,
    )

    async def _proxy_request(
        request: Request,
        app_name_raw: str,
        upstream_name_raw: str | None,
        forward_path: str,
    ) -> Response:
        cur_settings: ProxySettings = request.app.state.settings
        client: httpx.AsyncClient = request.app.state.http_client

        app_name = app_name_raw.strip().lower()
        clean_path = "/" + forward_path.lstrip("/")
        app_cfg = cur_settings.apps.get(app_name)
        if app_cfg is None:
            call_logger.warning(
                "REJECTED | APP=%s | %s %s | status=404 | reason=Unknown app",
                app_name,
                request.method,
                redact_secrets(clean_path),
            )
            raise HTTPException(
                status_code=404,
                detail=f"Unknown app '{app_name}'. Register it in apps.json first.",
            )

        try:
            _verify_app_auth(request, app_cfg)
        except HTTPException as exc:
            call_logger.warning(
                "REJECTED | APP=%s | %s %s | status=%s | reason=%s",
                app_cfg.name,
                request.method,
                redact_secrets(clean_path),
                exc.status_code,
                exc.detail,
            )
            raise

        if not rate_limiter.check(app_cfg.name, app_cfg.rate_limit_per_minute):
            call_logger.warning(
                "REJECTED | APP=%s | %s %s | status=429 | reason=Rate limit exceeded",
                app_cfg.name,
                request.method,
                redact_secrets(clean_path),
            )
            raise HTTPException(
                status_code=429,
                detail=f"Rate limit exceeded for app '{app_cfg.name}' ({app_cfg.rate_limit_per_minute}/min)",
            )

        try:
            upstream = _resolve_upstream(app_cfg, upstream_name_raw, cur_settings.upstreams)
        except HTTPException as exc:
            call_logger.warning(
                "REJECTED | APP=%s | %s %s | status=%s | reason=%s",
                app_cfg.name,
                request.method,
                redact_secrets(clean_path),
                exc.status_code,
                exc.detail,
            )
            raise

        # Enforce max body size
        body = await request.body()
        if len(body) > cur_settings.max_body_bytes:
            call_logger.warning(
                "REJECTED | APP=%s | %s %s | status=413 | reason=Body too large",
                app_cfg.name,
                request.method,
                redact_secrets(clean_path),
            )
            raise HTTPException(
                status_code=413,
                detail=f"Request body exceeds limit of {cur_settings.max_body_bytes} bytes",
            )

        query_str = request.url.query
        target_url = f"{upstream.base_url}{clean_path}"
        if query_str:
            target_url = f"{target_url}?{query_str}"

        call_number, today_number = stats.increment_call(app_cfg.name)
        t0 = time.perf_counter()
        fwd_headers = _forward_headers(request)

        try:
            req = client.build_request(
                method=request.method,
                url=target_url,
                headers=fwd_headers,
                content=body if body else None,
                timeout=httpx.Timeout(
                    connect=30.0,
                    read=upstream.timeout_seconds,
                    write=60.0,
                    pool=30.0,
                ),
            )
            upstream_resp = await client.send(req, stream=True)
        except httpx.TimeoutException as exc:
            duration_ms = int((time.perf_counter() - t0) * 1000)
            err_msg = f"Upstream timeout: {type(exc).__name__}"
            stats.record_completion(
                app_name=app_cfg.name,
                call_number=call_number,
                today_number=today_number,
                upstream=upstream.name,
                method=request.method,
                path=clean_path,
                status_code=504,
                duration_ms=duration_ms,
                bytes_out=0,
                is_stream=False,
                error_summary=err_msg,
            )
            call_logger.warning(
                format_call_log(
                    app_name=app_cfg.name,
                    call_number=call_number,
                    today_number=today_number,
                    method=request.method,
                    path=clean_path,
                    upstream=upstream.name,
                    status_code=504,
                    duration_ms=duration_ms,
                    error=err_msg,
                )
            )
            return JSONResponse(status_code=504, content={"error": err_msg})
        except httpx.HTTPError as exc:
            duration_ms = int((time.perf_counter() - t0) * 1000)
            err_msg = redact_secrets(f"Upstream error: {type(exc).__name__}: {exc}")
            stats.record_completion(
                app_name=app_cfg.name,
                call_number=call_number,
                today_number=today_number,
                upstream=upstream.name,
                method=request.method,
                path=clean_path,
                status_code=502,
                duration_ms=duration_ms,
                bytes_out=0,
                is_stream=False,
                error_summary=err_msg,
            )
            call_logger.error(
                format_call_log(
                    app_name=app_cfg.name,
                    call_number=call_number,
                    today_number=today_number,
                    method=request.method,
                    path=clean_path,
                    upstream=upstream.name,
                    status_code=502,
                    duration_ms=duration_ms,
                    error=err_msg,
                )
            )
            return JSONResponse(status_code=502, content={"error": "Upstream connection failed"})

        content_type = upstream_resp.headers.get("content-type", "")
        is_stream = "text/event-stream" in content_type.lower() or "chunked" in upstream_resp.headers.get(
            "transfer-encoding", ""
        ).lower()
        resp_headers = _response_headers(upstream_resp.headers, app_cfg.name, call_number, today_number)
        if is_stream:
            resp_headers["Cache-Control"] = "no-cache, no-store, must-revalidate"
            resp_headers["X-Accel-Buffering"] = "no"

        status_code = upstream_resp.status_code

        async def _stream_body() -> AsyncIterator[bytes]:
            total_bytes = 0
            stream_err: str | None = None
            try:
                async for chunk in upstream_resp.aiter_bytes():
                    if await request.is_disconnected():
                        stream_err = "client_disconnected"
                        break
                    total_bytes += len(chunk)
                    yield chunk
            except Exception as exc:
                stream_err = redact_secrets(f"{type(exc).__name__}: {exc}")
                raise
            finally:
                await upstream_resp.aclose()
                duration_ms = int((time.perf_counter() - t0) * 1000)
                stats.record_completion(
                    app_name=app_cfg.name,
                    call_number=call_number,
                    today_number=today_number,
                    upstream=upstream.name,
                    method=request.method,
                    path=clean_path,
                    status_code=status_code,
                    duration_ms=duration_ms,
                    bytes_out=total_bytes,
                    is_stream=is_stream,
                    error_summary=stream_err,
                )
                call_logger.info(
                    format_call_log(
                        app_name=app_cfg.name,
                        call_number=call_number,
                        today_number=today_number,
                        method=request.method,
                        path=clean_path,
                        upstream=upstream.name,
                        status_code=status_code,
                        duration_ms=duration_ms,
                        is_stream=is_stream,
                        error=stream_err,
                    )
                )

        return StreamingResponse(
            _stream_body(),
            status_code=status_code,
            headers=resp_headers,
            media_type=content_type or None,
        )

    @app.get("/health")
    async def health(request: Request) -> dict[str, Any]:
        cur: ProxySettings = request.app.state.settings
        return {
            "status": "ok",
            "uptime_seconds": round(time.monotonic() - started_at, 1),
            "apps": sorted(cur.apps.keys()),
            "upstreams": sorted(cur.upstreams.keys()),
            "connect_port": cur.connect_port,
        }

    @app.get("/stats")
    async def get_stats(request: Request) -> dict[str, Any]:
        cur: ProxySettings = request.app.state.settings
        _verify_admin(request, cur)
        apps_stats = stats.get_app_stats(list(cur.apps.keys()))
        total_all = sum(a["called_times"] for a in apps_stats)
        today_all = sum(a["today_calls"] for a in apps_stats)
        return {
            "total_calls_all_apps": total_all,
            "today_calls_all_apps": today_all,
            "apps": apps_stats,
        }

    @app.get("/logs")
    async def get_logs(request: Request, app_name: str | None = None, limit: int = 50) -> dict[str, Any]:
        cur: ProxySettings = request.app.state.settings
        _verify_admin(request, cur)
        clean_app = app_name.strip().lower() if app_name else None
        return {
            "items": stats.get_recent_logs(app_name=clean_app, limit=limit),
        }

    @app.post("/admin/reload")
    async def reload_config(request: Request) -> dict[str, Any]:
        cur: ProxySettings = request.app.state.settings
        _verify_admin(request, cur)
        upstreams, apps = load_registry(cur.config_path)
        cur.upstreams = upstreams
        cur.apps = apps
        call_logger.info(
            "Reloaded apps.json | Registered apps: %s | Upstreams: %s",
            ", ".join(sorted(apps.keys())),
            ", ".join(sorted(upstreams.keys())),
        )
        return {
            "reloaded": True,
            "apps": sorted(apps.keys()),
            "upstreams": sorted(upstreams.keys()),
        }

    # Route 1: Path-based multi-app proxy:
    #   /apps/{app_name}/{upstream_name}/{rest}  (when first path segment matches a known upstream)
    #   /apps/{app_name}/{rest}                  (uses app's default_upstream)
    @app.api_route(
        "/apps/{app_name}/{rest:path}",
        methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"],
    )
    async def proxy_by_app_path(request: Request, app_name: str, rest: str) -> Response:
        cur: ProxySettings = request.app.state.settings
        header_upstream = request.headers.get("x-proxy-upstream")
        parts = rest.split("/", 1)
        if not header_upstream and len(parts) == 2 and parts[0].lower() in cur.upstreams:
            upstream_name: str | None = parts[0].lower()
            forward_path = parts[1]
        else:
            upstream_name = header_upstream
            forward_path = rest
        return await _proxy_request(request, app_name, upstream_name, forward_path)

    # Route 2: Header-based /v1/* proxy (for clients that prefer X-Proxy-App header)
    @app.api_route(
        "/v1/{rest:path}",
        methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"],
    )
    async def proxy_by_header(request: Request, rest: str) -> Response:
        app_name = request.headers.get("x-proxy-app", "").strip()
        if not app_name:
            raise HTTPException(
                status_code=400,
                detail="Missing X-Proxy-App header (or call /apps/<app_name>/v1/... instead)",
            )
        upstream_name = request.headers.get("x-proxy-upstream")
        return await _proxy_request(request, app_name, upstream_name, f"v1/{rest}")

    return app


def get_app() -> FastAPI:
    """Factory entrypoint for uvicorn (`uvicorn proxy_service.app:get_app --factory`)."""
    return create_app()
