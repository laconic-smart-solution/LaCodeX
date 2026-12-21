import httpx
import pytest

from app.core.errors import ServiceUnavailableError, ValidationFailedError
from app.plugins.catalog import PluginCatalog, mcp_server_name, normalize_plugin


def _plugin(**overrides):
    item = {
        "id": "plugin_gmail",
        "name": "Gmail",
        "slug": "gmail",
        "summary": "Search, read, and draft email.",
        "verified_tier": "partner",
        "single_connector": True,
        "publisher": {"name": "Google"},
        "media": {"icons": [{"url": "https://example.com/gmail.png"}]},
        "components": [
            {
                "type": "mcp_server",
                "sign_in": "required",
                "endpoint": {"url": "https://gmailmcp.googleapis.com/mcp/v1"},
            }
        ],
    }
    item.update(overrides)
    return item


def test_normalize_keeps_remote_connector_fields():
    plugin = normalize_plugin(_plugin())
    assert plugin is not None
    assert plugin["connector_url"] == "https://gmailmcp.googleapis.com/mcp/v1"
    assert plugin["server_name"] == "gmail"
    assert plugin["kinds"] == ["connector"]
    assert plugin["installable"] is True
    assert plugin["sign_in_required"] is True


def test_skill_plugin_is_listed_and_not_installable():
    plugin = normalize_plugin(
        _plugin(
            id="plugin_skill",
            name="frontend-design",
            slug="frontend-design",
            single_connector=None,
            components=[{"type": "skill", "name": "frontend-design"}],
        )
    )
    assert plugin is not None
    assert plugin["kinds"] == ["skill"]
    assert plugin["installable"] is False
    assert plugin["connector_url"] is None


def test_http_connector_url_is_rejected():
    plugin = normalize_plugin(
        _plugin(components=[{"type": "mcp_server", "endpoint": {"url": "http://example.com/mcp"}}])
    )
    assert plugin is not None
    assert plugin["connector_url"] is None
    assert plugin["installable"] is False


def test_server_name_fits_mcp_rules():
    assert mcp_server_name("obra/superpowers") == "obra-superpowers"
    assert mcp_server_name("___") == "connector"


@pytest.mark.asyncio
async def test_list_plugins_reads_directory_page():
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/api/directory/plugins"
        assert request.url.params["limit"] == "24"
        assert request.url.params["q"] == "slack"
        return httpx.Response(200, json={"data": [_plugin(name="Slack", slug="slack", id="plugin_slack")], "next_page": "page_abc"})

    result = await PluginCatalog(transport=httpx.MockTransport(handler)).list_plugins(q="slack")
    assert result["items"][0]["name"] == "Slack"
    assert result["next_page"] == "page_abc"


@pytest.mark.asyncio
async def test_skills_filter_skips_connectors():
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.params["limit"] == "50"
        assert "filter" not in request.url.params
        return httpx.Response(
            200,
            json={
                "data": [
                    _plugin(),
                    _plugin(
                        id="plugin_skill",
                        name="frontend-design",
                        slug="frontend-design",
                        single_connector=None,
                        components=[{"type": "skill"}],
                    ),
                ],
                "next_page": None,
            },
        )

    result = await PluginCatalog(transport=httpx.MockTransport(handler)).list_plugins(kind="skills")
    assert [item["name"] for item in result["items"]] == ["frontend-design"]


@pytest.mark.asyncio
async def test_bad_page_token_is_rejected():
    with pytest.raises(ValidationFailedError):
        await PluginCatalog().list_plugins(page="../secret")


@pytest.mark.asyncio
async def test_directory_failure_is_unavailable():
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(503, json={"error": "down"})

    with pytest.raises(ServiceUnavailableError):
        await PluginCatalog(transport=httpx.MockTransport(handler)).list_plugins()
