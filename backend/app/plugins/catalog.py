"""Read Claude's public plugin directory and keep only the fields the Plugins page needs."""

from __future__ import annotations

import re
from typing import Any
from urllib.parse import urlparse

import httpx

from app.core.errors import ServiceUnavailableError, ValidationFailedError

DIRECTORY_URL = "https://api.anthropic.com/api/directory/plugins"
KINDS = ("all", "connectors", "skills", "addons")
ADDON_TYPES = {
    "agent",
    "command",
    "hook",
    "hook_mod",
    "desktop_extension",
    "cli",
    "language_server",
    "monitor",
    "built_in_service",
}
_PAGE = re.compile(r"^page_[A-Za-z0-9_=-]{1,400}$")
_MAX_SCAN_PAGES = 4


def mcp_server_name(slug: str) -> str:
    name = re.sub(r"[^a-z0-9_-]+", "-", slug.lower())
    name = re.sub(r"-+", "-", name).strip("-_")[:32].rstrip("-_")
    if not name or "__" in name:
        return "connector"
    return name


def https_url(value: object) -> str | None:
    if not isinstance(value, str) or not value.strip():
        return None
    parsed = urlparse(value.strip())
    if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password:
        return None
    return value.strip()


def component_types(item: dict[str, Any]) -> set[str]:
    types: set[str] = set()
    components = item.get("components")
    if not isinstance(components, list):
        return types
    for component in components:
        if isinstance(component, dict) and isinstance(component.get("type"), str):
            types.add(component["type"])
    return types


def plugin_kinds(item: dict[str, Any]) -> list[str]:
    types = component_types(item)
    kinds: list[str] = []
    if item.get("single_connector") is True or "mcp_server" in types:
        kinds.append("connector")
    if "skill" in types:
        kinds.append("skill")
    if types & ADDON_TYPES or (not kinds):
        kinds.append("addon")
    return kinds


def matches_kind(item: dict[str, Any], kind: str) -> bool:
    if kind == "all":
        return True
    kinds = plugin_kinds(item)
    if kind == "connectors":
        return "connector" in kinds
    if kind == "skills":
        return "skill" in kinds
    if kind == "addons":
        return "addon" in kinds
    return False


def connector_url(item: dict[str, Any]) -> str | None:
    components = item.get("components")
    if not isinstance(components, list):
        return None
    for component in components:
        if not isinstance(component, dict) or component.get("type") != "mcp_server":
            continue
        endpoint = component.get("endpoint")
        if isinstance(endpoint, dict):
            url = https_url(endpoint.get("url"))
            if url:
                return url
    return None


def sign_in_required(item: dict[str, Any]) -> bool:
    components = item.get("components")
    if not isinstance(components, list):
        return False
    for component in components:
        if isinstance(component, dict) and component.get("sign_in") == "required":
            return True
    return False


def icon_url(item: dict[str, Any]) -> str | None:
    media = item.get("media")
    icons = media.get("icons") if isinstance(media, dict) else None
    if not isinstance(icons, list):
        return None
    for icon in icons:
        if isinstance(icon, dict):
            url = https_url(icon.get("url"))
            if url:
                return url
    return None


def normalize_plugin(item: object) -> dict[str, Any] | None:
    if not isinstance(item, dict):
        return None
    plugin_id = item.get("id")
    name = item.get("name")
    slug = item.get("slug")
    if not isinstance(plugin_id, str) or not plugin_id.strip():
        return None
    if not isinstance(name, str) or not name.strip():
        return None
    if not isinstance(slug, str) or not slug.strip():
        slug = name
    publisher = item.get("publisher")
    publisher_name = publisher.get("name") if isinstance(publisher, dict) else None
    summary = item.get("summary")
    url = connector_url(item)
    return {
        "id": plugin_id.strip(),
        "name": name.strip(),
        "slug": slug.strip(),
        "summary": summary.strip() if isinstance(summary, str) else "",
        "icon_url": icon_url(item),
        "publisher": publisher_name.strip() if isinstance(publisher_name, str) else "",
        "verified_tier": item.get("verified_tier") if isinstance(item.get("verified_tier"), str) else "",
        "kinds": plugin_kinds(item),
        "connector_url": url,
        "server_name": mcp_server_name(slug),
        "sign_in_required": sign_in_required(item),
        "installable": url is not None,
    }


def clean_query(q: str | None) -> str | None:
    if q is None:
        return None
    text = q.strip()
    if not text:
        return None
    if len(text) > 80:
        raise ValidationFailedError("Search text is too long.")
    return text


def clean_page(page: str | None) -> str | None:
    if page is None or not page.strip():
        return None
    token = page.strip()
    if not _PAGE.fullmatch(token):
        raise ValidationFailedError("That plugin page is not valid.")
    return token


def clean_kind(kind: str | None) -> str:
    value = (kind or "all").strip().lower()
    if value not in KINDS:
        raise ValidationFailedError("Unknown plugin filter.")
    return value


def clean_limit(limit: int) -> int:
    if limit < 1 or limit > 50:
        raise ValidationFailedError("Plugin page size must be between 1 and 50.")
    return limit


class PluginCatalog:
    def __init__(self, *, transport: httpx.AsyncBaseTransport | None = None) -> None:
        self._transport = transport

    async def _fetch(self, params: dict[str, str | int]) -> dict[str, Any]:
        try:
            async with httpx.AsyncClient(transport=self._transport, timeout=httpx.Timeout(15.0)) as client:
                response = await client.get(DIRECTORY_URL, params=params)
        except httpx.HTTPError as exc:
            raise ServiceUnavailableError("The plugin directory could not be loaded.") from exc
        if response.status_code != 200:
            raise ServiceUnavailableError("The plugin directory could not be loaded.")
        payload = response.json()
        if not isinstance(payload, dict) or not isinstance(payload.get("data"), list):
            raise ServiceUnavailableError("The plugin directory could not be loaded.")
        return payload

    async def list_plugins(
        self,
        *,
        q: str | None = None,
        page: str | None = None,
        limit: int = 24,
        kind: str = "all",
    ) -> dict[str, Any]:
        query = clean_query(q)
        cursor = clean_page(page)
        size = clean_limit(limit)
        selected = clean_kind(kind)
        items: list[dict[str, Any]] = []
        next_page: str | None = None
        scans = 1 if selected == "all" else _MAX_SCAN_PAGES
        for _ in range(scans):
            params: dict[str, str | int] = {"limit": size if selected == "all" else 50}
            if query:
                params["q"] = query
            if cursor:
                params["page"] = cursor
            payload = await self._fetch(params)
            for raw in payload["data"]:
                plugin = normalize_plugin(raw)
                if plugin and matches_kind(raw if isinstance(raw, dict) else {}, selected):
                    items.append(plugin)
            raw_next = payload.get("next_page")
            next_page = raw_next if isinstance(raw_next, str) and raw_next else None
            if selected == "all" or len(items) >= size or not next_page:
                break
            cursor = next_page
        return {"items": items, "next_page": next_page}
