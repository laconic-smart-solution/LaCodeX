import httpx
import pytest

from app.core.errors import NotFoundError, ValidationFailedError
from app.plugins.icons import clean_icon_url, fetch_plugin_icon, image_media_type


def test_icon_url_must_be_public_https():
    assert clean_icon_url("https://t0.gstatic.com/favicon.ico") == "https://t0.gstatic.com/favicon.ico"
    for bad in (
        "http://example.com/icon.png",
        "https://localhost/icon.png",
        "https://user:pass@example.com/icon.png",
        "https://example.com:8443/icon.png",
        "",
    ):
        with pytest.raises(ValidationFailedError):
            clean_icon_url(bad)


def test_only_image_types_are_kept():
    assert image_media_type("image/png; charset=binary") == "image/png"
    assert image_media_type("text/html") is None


@pytest.mark.asyncio
async def test_fetch_returns_image_bytes():
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.host == "cdn.example.com"
        return httpx.Response(200, content=b"png-bytes", headers={"content-type": "image/png"})

    body, media = await fetch_plugin_icon(
        "https://cdn.example.com/gmail.png",
        transport=httpx.MockTransport(handler),
        resolve_host=False,
    )
    assert body == b"png-bytes"
    assert media == "image/png"


@pytest.mark.asyncio
async def test_fetch_follows_https_redirect():
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/start":
            return httpx.Response(302, headers={"location": "https://cdn.example.com/icon.png"})
        return httpx.Response(200, content=b"icon", headers={"content-type": "image/webp"})

    body, media = await fetch_plugin_icon(
        "https://cdn.example.com/start",
        transport=httpx.MockTransport(handler),
        resolve_host=False,
    )
    assert body == b"icon"
    assert media == "image/webp"


@pytest.mark.asyncio
async def test_html_icon_is_rejected():
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, content=b"<html></html>", headers={"content-type": "text/html"})

    with pytest.raises(NotFoundError):
        await fetch_plugin_icon(
            "https://cdn.example.com/icon",
            transport=httpx.MockTransport(handler),
            resolve_host=False,
        )
