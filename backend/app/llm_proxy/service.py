"""Authenticated Anthropic-compatible streaming proxy forwarding Claude Code requests to LiteLLM.

Security invariants:
* Authenticates with a short-lived hashed device token or a hashed Laconic API key (``lcn_…``).
  Never accepts a LiteLLM master key or a real Claude key from the client.
* Device tokens re-verify active user, active device, active local session, `local:sessions`, and
  explicit `claude_access_eligible == 'APPROVED'`. LCN keys re-verify an active, approved user.
* Validates model allowlist, maximum body size, rate limit, concurrency limit, and monthly budget.
* Resolves the user's LiteLLM virtual key server-side. LiteLLM then calls Anthropic with the real
  Claude key an admin stored for that user. Neither key is returned to the caller.
* Streams SSE responses directly without buffering the full body, cancelling upstream on disconnect.
* Never logs Authorization, x-api-key, ANTHROPIC_AUTH_TOKEN, LCN keys, or LiteLLM keys.
"""

from __future__ import annotations

import asyncio
import json
import logging
import time
import uuid
from collections.abc import AsyncIterator
from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any

import httpx
from fastapi import Request
from fastapi.responses import Response, StreamingResponse
from sqlalchemy import select

from app.audit.service import RequestContext, record_audit
from app.billing.credits import ensure_credit
from app.core.container import Container
from app.core.errors import (
    AuthenticationError,
    PayloadTooLargeError,
    PermissionDeniedError,
    QuotaExceededError,
    RateLimitedError,
    ServiceUnavailableError,
    ValidationFailedError,
)
from app.devices.service import CLAUDE_NOT_ENABLED_MESSAGE, DeviceService
from app.litellm.user_keys import MISSING_KEY_MESSAGE, read_user_key
from app.models import CodingSession, Device, User
from app.models.enums import ClaudeEligibilityStatus, CostSource
from app.security.lcn_keys import PREFIX as LCN_PREFIX
from app.security.lcn_keys import hash_lcn_key
from app.usage.service import UsageService

log = logging.getLogger(__name__)

_PASSTHROUGH_REQUEST_HEADERS = ("anthropic-version", "anthropic-beta", "anthropic-dangerous-direct-browser-access")
_PASSTHROUGH_RESPONSE_HEADERS = ("anthropic-ratelimit-requests-limit", "anthropic-ratelimit-requests-remaining",
                                 "anthropic-ratelimit-tokens-limit", "anthropic-ratelimit-tokens-remaining",
                                 "retry-after", "request-id")


def extract_proxy_credential(request: Request) -> str:
    """Extract a device token or LCN API key from Authorization: Bearer or x-api-key."""
    auth = request.headers.get("authorization")
    if auth and auth.lower().startswith("bearer "):
        return auth[7:].strip()
    api_key = request.headers.get("x-api-key")
    if api_key:
        return api_key.strip()
    raise AuthenticationError("Missing API key")


@dataclass
class ProxyCaller:
    user: User
    auth_kind: str
    device: Device | None = None
    session: CodingSession | None = None


class LLMProxyService:
    def __init__(self, container: Container) -> None:
        self.container = container
        self.settings = container.settings

    def _reject_master_key(self, raw_token: str) -> None:
        master = self.settings.litellm_master_key.get_secret_value() if self.settings.litellm_master_key else None
        if master and raw_token == master:
            raise AuthenticationError("Master keys are not accepted on this endpoint")

    def _validate_model(self, model: Any) -> str:
        if not isinstance(model, str) or not model.strip():
            raise ValidationFailedError("A valid 'model' field is required")
        allowed = set(self.settings.claude_allowed_models) | {self.settings.claude_small_fast_model}
        if model not in allowed:
            raise PermissionDeniedError(
                f"Model '{model}' is not permitted",
                code="MODEL_NOT_ALLOWED",
                details={"allowed_models": sorted(allowed)},
            )
        return model

    async def _read_bounded_json(self, request: Request) -> tuple[bytes, dict[str, Any]]:
        limit = self.settings.llm_proxy_max_body_bytes
        content_length = request.headers.get("content-length")
        if content_length:
            try:
                if int(content_length) > limit:
                    raise PayloadTooLargeError(f"Request body exceeds limit of {limit} bytes")
            except ValueError:
                pass

        chunks: list[bytes] = []
        total = 0
        async for chunk in request.stream():
            total += len(chunk)
            if total > limit:
                raise PayloadTooLargeError(f"Request body exceeds limit of {limit} bytes")
            chunks.append(chunk)
        raw = b"".join(chunks)
        try:
            parsed = json.loads(raw)
        except ValueError as exc:
            raise ValidationFailedError("Request body must be valid JSON") from exc
        if not isinstance(parsed, dict):
            raise ValidationFailedError("Request body must be a JSON object")
        return raw, parsed

    async def _caller_from_lcn(self, db, raw_key: str) -> ProxyCaller:
        user = await db.scalar(select(User).where(User.lcn_key_hash == hash_lcn_key(raw_key)))
        if user is None:
            raise AuthenticationError("Invalid API key")
        if not user.is_active:
            raise AuthenticationError("User account is deactivated")
        if user.claude_access_eligible != ClaudeEligibilityStatus.APPROVED.value:
            raise PermissionDeniedError(CLAUDE_NOT_ENABLED_MESSAGE, code="CLAUDE_ACCESS_NOT_ENABLED")
        # Fail before upstream. LiteLLM calls Anthropic with this stored key, not with the LCN key.
        if read_user_key(self.container.secrets, user.id) is None:
            raise ServiceUnavailableError(MISSING_KEY_MESSAGE, code="ANTHROPIC_KEY_MISSING")
        user.lcn_key_last_used_at = datetime.now(UTC)
        await db.flush()
        return ProxyCaller(user=user, auth_kind="lcn")

    async def _caller_from_token(self, db, raw_token: str) -> ProxyCaller:
        if raw_token.startswith(LCN_PREFIX):
            return await self._caller_from_lcn(db, raw_token)
        verified = await DeviceService(db, self.settings).verify_token(raw_token)
        return ProxyCaller(
            user=verified.user, auth_kind="device", device=verified.device, session=verified.session
        )

    async def _prepare(
        self, request: Request, *, require_budget: bool
    ) -> tuple[ProxyCaller, bytes, dict[str, Any], str, str]:
        raw_token = extract_proxy_credential(request)
        self._reject_master_key(raw_token)

        raw_body, payload = await self._read_bounded_json(request)
        model = self._validate_model(payload.get("model"))

        async with self.container.database.session() as db:
            ctx_auth = await self._caller_from_token(db, raw_token)
            user = ctx_auth.user

            rate = await self.container.broker.incr_window(f"ratelimit:llm:{user.id}", 60)
            if rate > self.settings.llm_proxy_rate_limit_per_minute:
                raise RateLimitedError(
                    "LLM proxy rate limit exceeded",
                    details={"limit_per_minute": self.settings.llm_proxy_rate_limit_per_minute},
                )

            if require_budget:
                await ensure_credit(db, user.id)
                budget = await UsageService(db, self.settings).budget_status(user)
                if budget["exceeded"]:
                    raise QuotaExceededError(
                        "Monthly AI budget exhausted",
                        code="BUDGET_EXCEEDED",
                        details=budget,
                    )

            credential = await self.container.gateway.credential_for(db, user)
            db.expunge_all()

        return ctx_auth, raw_body, payload, model, credential.token

    def _build_upstream_headers(self, request: Request, litellm_key: str) -> dict[str, str]:
        headers = {
            "Authorization": f"Bearer {litellm_key}",
            "Content-Type": "application/json",
            "Accept": request.headers.get("accept", "application/json"),
        }
        for name in _PASSTHROUGH_REQUEST_HEADERS:
            val = request.headers.get(name)
            if val:
                headers[name] = val
        return headers

    async def _record_proxy_usage(
        self,
        verified: ProxyCaller,
        model: str,
        input_tokens: int,
        output_tokens: int,
        cache_read: int,
        cache_creation: int,
        status_label: str,
        duration_ms: int,
        req_ctx: RequestContext,
        endpoint: str,
    ) -> None:
        try:
            async with self.container.database.session() as db:
                if input_tokens or output_tokens or cache_read or cache_creation:
                    await UsageService(db, self.settings).record(
                        user_id=verified.user.id,
                        workspace_id=verified.session.workspace_id if verified.session else None,
                        project_id=verified.session.project_id if verified.session else None,
                        session_id=verified.session.id if verified.session else None,
                        rows=[{
                            "model": model,
                            "input_tokens": input_tokens,
                            "output_tokens": output_tokens,
                            "cache_read_tokens": cache_read,
                            "cache_creation_tokens": cache_creation,
                            "estimated_cost_usd": Decimal(0),
                        }],
                        api_requests=1,
                        request_status=status_label,
                        external_id=f"llmproxy:{uuid.uuid4()}",
                        cost_source=CostSource.LITELLM_ESTIMATE,
                    )
                if verified.session is not None:
                    resource_type, resource_id = "session", verified.session.id
                elif verified.device is not None:
                    resource_type, resource_id = "device", verified.device.id
                else:
                    resource_type, resource_id = "user", verified.user.id
                await record_audit(
                    db,
                    "llm.proxy_request",
                    actor_id=verified.user.id,
                    resource_type=resource_type,
                    resource_id=resource_id,
                    status=status_label,
                    details={
                        "endpoint": endpoint,
                        "model": model,
                        "auth": verified.auth_kind,
                        "device_id": str(verified.device.id) if verified.device else None,
                        "input_tokens": input_tokens,
                        "output_tokens": output_tokens,
                        "duration_ms": duration_ms,
                    },
                    context=req_ctx,
                )
        except Exception:
            log.exception("failed to persist llm proxy usage/audit")

    async def proxy_messages(self, request: Request, req_ctx: RequestContext) -> Response:
        return await self._forward(request, req_ctx, upstream_path="/v1/messages", require_budget=True)

    async def proxy_count_tokens(self, request: Request, req_ctx: RequestContext) -> Response:
        return await self._forward(request, req_ctx, upstream_path="/v1/messages/count_tokens", require_budget=False)

    async def _forward(
        self, request: Request, req_ctx: RequestContext, *, upstream_path: str, require_budget: bool
    ) -> Response:
        started = time.perf_counter()
        verified, raw_body, payload, model, litellm_key = await self._prepare(
            request, require_budget=require_budget
        )

        # Enforce per-user concurrent request cap
        sem = self.container.llm_semaphore_for(verified.user.id)
        if sem.locked():
            raise RateLimitedError(
                "Too many concurrent model requests for this account",
                details={"max_concurrent": self.settings.llm_proxy_max_concurrent_per_user},
            )

        is_stream = bool(payload.get("stream")) and upstream_path == "/v1/messages"
        upstream_headers = self._build_upstream_headers(request, litellm_key)
        client = self.container.llm_http_client

        if is_stream:
            await sem.acquire()
            try:
                req = client.build_request("POST", upstream_path, content=raw_body, headers=upstream_headers)
                upstream_resp = await client.send(req, stream=True)
            except httpx.TimeoutException as exc:
                sem.release()
                log.warning("llm proxy upstream timeout", extra={"path": upstream_path, "model": model})
                raise ServiceUnavailableError("AI gateway timed out", code="GATEWAY_TIMEOUT") from exc
            except httpx.HTTPError as exc:
                sem.release()
                log.warning("llm proxy upstream error", extra={"path": upstream_path, "error": type(exc).__name__})
                raise ServiceUnavailableError("AI gateway is unavailable", code="GATEWAY_UNAVAILABLE") from exc

            if upstream_resp.status_code >= 400:
                body = await upstream_resp.aread()
                await upstream_resp.aclose()
                sem.release()
                duration_ms = int((time.perf_counter() - started) * 1000)
                await self._record_proxy_usage(
                    verified, model, 0, 0, 0, 0, f"http_{upstream_resp.status_code}", duration_ms, req_ctx, upstream_path
                )
                return self._safe_upstream_error(upstream_resp.status_code, body, upstream_resp.headers)

            resp_headers = {
                "Cache-Control": "no-cache, no-store",
                "X-Accel-Buffering": "no",
            }
            for h in _PASSTHROUGH_RESPONSE_HEADERS:
                if h in upstream_resp.headers:
                    resp_headers[h] = upstream_resp.headers[h]

            async def event_stream() -> AsyncIterator[bytes]:
                in_tok = 0
                out_tok = 0
                cache_read = 0
                cache_create = 0
                line_buf = b""
                status_label = "ok"
                try:
                    async for chunk in upstream_resp.aiter_bytes():
                        if await request.is_disconnected():
                            status_label = "client_disconnected"
                            break
                        if chunk:
                            # Inspect SSE data lines without buffering the whole response
                            line_buf += chunk
                            while b"\n" in line_buf:
                                line, line_buf = line_buf.split(b"\n", 1)
                                stripped = line.strip()
                                if stripped.startswith(b"data:"):
                                    raw_json = stripped[5:].strip()
                                    if raw_json and raw_json != b"[DONE]":
                                        try:
                                            evt = json.loads(raw_json)
                                            u = evt.get("usage") or (evt.get("message") or {}).get("usage")
                                            if isinstance(u, dict):
                                                in_tok = max(in_tok, int(u.get("input_tokens") or 0))
                                                out_tok = max(out_tok, int(u.get("output_tokens") or 0))
                                                cache_read = max(cache_read, int(u.get("cache_read_input_tokens") or 0))
                                                cache_create = max(
                                                    cache_create, int(u.get("cache_creation_input_tokens") or 0)
                                                )
                                        except ValueError:
                                            pass
                            yield chunk
                except asyncio.CancelledError:
                    status_label = "cancelled"
                    raise
                except httpx.HTTPError:
                    status_label = "stream_error"
                    log.warning("llm proxy stream interrupted", extra={"model": model})
                finally:
                    await upstream_resp.aclose()
                    sem.release()
                    duration_ms = int((time.perf_counter() - started) * 1000)
                    await self._record_proxy_usage(
                        verified,
                        model,
                        in_tok,
                        out_tok,
                        cache_read,
                        cache_create,
                        status_label,
                        duration_ms,
                        req_ctx,
                        upstream_path,
                    )

            media_type = upstream_resp.headers.get("content-type", "text/event-stream")
            return StreamingResponse(event_stream(), status_code=upstream_resp.status_code,
                                     headers=resp_headers, media_type=media_type)

        # Non-streaming request
        async with sem:
            try:
                upstream_resp = await client.post(upstream_path, content=raw_body, headers=upstream_headers)
            except httpx.TimeoutException as exc:
                log.warning("llm proxy upstream timeout", extra={"path": upstream_path, "model": model})
                raise ServiceUnavailableError("AI gateway timed out", code="GATEWAY_TIMEOUT") from exc
            except httpx.HTTPError as exc:
                log.warning("llm proxy upstream error", extra={"path": upstream_path, "error": type(exc).__name__})
                raise ServiceUnavailableError("AI gateway is unavailable", code="GATEWAY_UNAVAILABLE") from exc

        duration_ms = int((time.perf_counter() - started) * 1000)
        if upstream_resp.status_code >= 400:
            await self._record_proxy_usage(
                verified, model, 0, 0, 0, 0, f"http_{upstream_resp.status_code}", duration_ms, req_ctx, upstream_path
            )
            return self._safe_upstream_error(upstream_resp.status_code, upstream_resp.content, upstream_resp.headers)

        in_tok = out_tok = cache_read = cache_create = 0
        try:
            data = upstream_resp.json()
            u = data.get("usage") if isinstance(data, dict) else None
            if isinstance(u, dict):
                in_tok = int(u.get("input_tokens") or 0)
                out_tok = int(u.get("output_tokens") or 0)
                cache_read = int(u.get("cache_read_input_tokens") or 0)
                cache_create = int(u.get("cache_creation_input_tokens") or 0)
        except ValueError:
            pass

        await self._record_proxy_usage(
            verified, model, in_tok, out_tok, cache_read, cache_create, "ok", duration_ms, req_ctx, upstream_path
        )
        resp_headers = {}
        for h in _PASSTHROUGH_RESPONSE_HEADERS:
            if h in upstream_resp.headers:
                resp_headers[h] = upstream_resp.headers[h]
        return Response(
            content=upstream_resp.content,
            status_code=upstream_resp.status_code,
            media_type=upstream_resp.headers.get("content-type", "application/json"),
            headers=resp_headers,
        )

    @staticmethod
    def _safe_upstream_error(status_code: int, body: bytes, headers: httpx.Headers) -> Response:
        """Forward Anthropic-shaped upstream error safely without leaking secrets or stack traces."""
        from app.security.redaction import redact

        try:
            parsed = json.loads(body)
            safe_body = json.dumps(redact(parsed)).encode("utf-8")
            media_type = "application/json"
        except ValueError:
            safe_body = json.dumps({
                "type": "error",
                "error": {"type": "api_error", "message": f"Upstream AI gateway error ({status_code})"},
            }).encode("utf-8")
            media_type = "application/json"

        out_headers = {}
        if "retry-after" in headers:
            out_headers["retry-after"] = headers["retry-after"]
        # Map 5xx gateway errors cleanly; preserve 4xx Anthropic status codes (400, 429, etc.)
        return Response(content=safe_body, status_code=status_code, media_type=media_type, headers=out_headers)
