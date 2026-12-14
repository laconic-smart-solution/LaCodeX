"""Authenticated Anthropic-compatible LLM proxy endpoints for local Claude Code sessions."""

from __future__ import annotations

from fastapi import APIRouter, Request
from fastapi.responses import Response

from app.api.deps import ContainerDep, CtxDep
from app.llm_proxy.service import LLMProxyService
from app.schemas.common import ERROR_RESPONSES

router = APIRouter(prefix="/llm", tags=["llm-proxy"], responses=ERROR_RESPONSES)


@router.post("/v1/messages", summary="Anthropic Messages API streaming proxy (device token or LCN key)")
async def proxy_messages(request: Request, container: ContainerDep, ctx: CtxDep) -> Response:
    return await LLMProxyService(container).proxy_messages(request, ctx)


@router.post("/v1/messages/count_tokens", summary="Anthropic token counting proxy (device token or LCN key)")
async def proxy_count_tokens(request: Request, container: ContainerDep, ctx: CtxDep) -> Response:
    return await LLMProxyService(container).proxy_count_tokens(request, ctx)
