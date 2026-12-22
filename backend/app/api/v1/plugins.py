"""Claude plugin directory for the signed-in Plugins page."""

from __future__ import annotations

from fastapi import APIRouter, Query
from fastapi.responses import Response

from app.api.deps import CurrentUser
from app.plugins.catalog import PluginCatalog
from app.plugins.icons import fetch_plugin_icon
from app.schemas.common import ERROR_RESPONSES

router = APIRouter(prefix="/plugins", tags=["plugins"], responses=ERROR_RESPONSES)


@router.get("", summary="List plugins from Claude's public directory")
async def list_plugins(
    _: CurrentUser,
    q: str | None = Query(default=None, max_length=80),
    page: str | None = Query(default=None, max_length=420),
    limit: int = Query(default=24, ge=1, le=50),
    kind: str = Query(default="all", max_length=20),
) -> dict:
    return await PluginCatalog().list_plugins(q=q, page=page, limit=limit, kind=kind)


@router.get("/icon", summary="Plugin icon from the public directory")
async def plugin_icon(_: CurrentUser, url: str = Query(min_length=1, max_length=2000)) -> Response:
    body, media = await fetch_plugin_icon(url)
    return Response(content=body, media_type=media, headers={"Cache-Control": "private, max-age=86400"})
