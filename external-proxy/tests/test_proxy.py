from __future__ import annotations

import json
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from proxy_service.app import create_app
from proxy_service.config import AppConfig, ProxySettings, UpstreamConfig


def _build_settings(tmp_path: Path, *, admin_key: str | None = None, key_env: str | None = None) -> ProxySettings:
    config_file = tmp_path / "apps.json"
    config_file.write_text(
        json.dumps(
            {
                "upstreams": {
                    "anthropic": {"base_url": "https://api.anthropic.com", "timeout_seconds": 60},
                    "openai": {"base_url": "https://api.openai.com", "timeout_seconds": 60},
                },
                "apps": {
                    "lacodex": {
                        "display_name": "LaCodeX",
                        "enabled": True,
                        "default_upstream": "anthropic",
                        "allowed_upstreams": ["anthropic"],
                        "proxy_key_env": key_env,
                        "rate_limit_per_minute": 100,
                    },
                    "erp-bot": {
                        "display_name": "ERP Bot",
                        "enabled": True,
                        "default_upstream": "openai",
                        "allowed_upstreams": ["openai", "anthropic"],
                        "rate_limit_per_minute": 100,
                    },
                },
            }
        ),
        encoding="utf-8",
    )
    return ProxySettings(
        host="127.0.0.1",
        port=8090,
        config_path=config_file,
        db_path=tmp_path / "data" / "stats.db",
        log_dir=tmp_path / "logs",
        admin_key=admin_key,
        upstreams={
            "anthropic": UpstreamConfig(name="anthropic", base_url="https://api.anthropic.com", timeout_seconds=60),
            "openai": UpstreamConfig(name="openai", base_url="https://api.openai.com", timeout_seconds=60),
        },
        apps={
            "lacodex": AppConfig(
                name="lacodex",
                display_name="LaCodeX",
                enabled=True,
                default_upstream="anthropic",
                allowed_upstreams=("anthropic",),
                proxy_key_env=key_env,
                rate_limit_per_minute=100,
            ),
            "erp-bot": AppConfig(
                name="erp-bot",
                display_name="ERP Bot",
                enabled=True,
                default_upstream="openai",
                allowed_upstreams=("openai", "anthropic"),
                proxy_key_env=None,
                rate_limit_per_minute=100,
            ),
        },
    )


def test_multi_app_streaming_call_counting_and_log_output(tmp_path: Path):
    seen_requests: list[tuple[str, str, dict[str, str]]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen_requests.append((request.method, str(request.url), dict(request.headers)))
        if str(request.url).startswith("https://api.anthropic.com/v1/messages"):
            sse = b'event: message_start\ndata: {"type":"message_start"}\n\nevent: message_stop\ndata: {"type":"message_stop"}\n\n'
            return httpx.Response(200, content=sse, headers={"content-type": "text/event-stream"})
        return httpx.Response(200, json={"ok": True, "url": str(request.url)})

    mock_client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    settings = _build_settings(tmp_path)
    app = create_app(settings, http_client=mock_client)

    with TestClient(app) as client:
        # 1st call from lacodex via path routing (SSE streaming)
        r1 = client.post(
            "/apps/lacodex/v1/messages",
            json={"model": "claude-sonnet-5-5", "stream": True},
            headers={"x-api-key": "sk-ant-supersecretkey123456"},
        )
        assert r1.status_code == 200
        assert "event: message_start" in r1.text
        assert r1.headers["x-proxy-app"] == "lacodex"
        assert r1.headers["x-proxy-app-call-count"] == "1"
        assert r1.headers["x-proxy-app-today-count"] == "1"

        # 2nd call from lacodex via /v1/* header routing
        r2 = client.post(
            "/v1/messages",
            json={"model": "claude-sonnet-5-5"},
            headers={"X-Proxy-App": "lacodex"},
        )
        assert r2.status_code == 200
        assert r2.headers["x-proxy-app-call-count"] == "2"
        assert r2.headers["x-proxy-app-today-count"] == "2"

        # 1st call from erp-bot to openai default upstream
        r3 = client.post("/apps/erp-bot/v1/chat/completions", json={"model": "gpt-4o"})
        assert r3.status_code == 200
        assert r3.json()["url"] == "https://api.openai.com/v1/chat/completions"
        assert r3.headers["x-proxy-app"] == "erp-bot"
        assert r3.headers["x-proxy-app-call-count"] == "1"

        # Verify /stats reflects exact per-app called times
        stats_resp = client.get("/stats")
        assert stats_resp.status_code == 200
        stats_data = stats_resp.json()
        assert stats_data["total_calls_all_apps"] == 3
        by_app = {a["app_name"]: a for a in stats_data["apps"]}
        assert by_app["lacodex"]["called_times"] == 2
        assert by_app["lacodex"]["today_calls"] == 2
        assert by_app["erp-bot"]["called_times"] == 1

        # Verify /logs returns recorded entries
        logs_resp = client.get("/logs?app_name=lacodex")
        assert logs_resp.status_code == 200
        assert len(logs_resp.json()["items"]) == 2
        assert logs_resp.json()["items"][0]["call_number"] == 2

    # Verify log file contains app name + called times and NEVER leaks secrets
    log_text = (tmp_path / "logs" / "proxy.log").read_text(encoding="utf-8")
    assert "APP=lacodex | CALLED=1 (today=1)" in log_text
    assert "APP=lacodex | CALLED=2 (today=2)" in log_text
    assert "APP=erp-bot | CALLED=1 (today=1)" in log_text
    assert "sk-ant-supersecretkey123456" not in log_text


def test_app_auth_upstream_allowlist_and_admin_key(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("TEST_LACODEX_KEY", "secret-app-token-999")

    def handler(request: httpx.Request) -> httpx.Response:
        # Ensure X-Proxy-Key is stripped before forwarding upstream
        assert "x-proxy-key" not in {k.lower() for k in request.headers.keys()}
        return httpx.Response(200, json={"ok": True})

    mock_client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    settings = _build_settings(tmp_path, admin_key="admin-secret", key_env="TEST_LACODEX_KEY")
    app = create_app(settings, http_client=mock_client)

    with TestClient(app) as client:
        # Missing app proxy key -> 401
        r_no_key = client.post("/apps/lacodex/v1/messages", json={})
        assert r_no_key.status_code == 401

        # Wrong app proxy key -> 401
        r_bad_key = client.post(
            "/apps/lacodex/v1/messages",
            json={},
            headers={"X-Proxy-Key": "wrong"},
        )
        assert r_bad_key.status_code == 401

        # Correct key -> 200
        r_ok = client.post(
            "/apps/lacodex/v1/messages",
            json={},
            headers={"X-Proxy-Key": "secret-app-token-999"},
        )
        assert r_ok.status_code == 200

        # Disallowed upstream (lacodex cannot call openai) -> 403
        r_forbidden_up = client.post(
            "/apps/lacodex/openai/v1/chat/completions",
            json={},
            headers={"X-Proxy-Key": "secret-app-token-999"},
        )
        assert r_forbidden_up.status_code == 403

        # Unknown app -> 404
        r_unknown = client.post("/apps/unknown-app/v1/messages", json={})
        assert r_unknown.status_code == 404

        # Admin endpoints require X-Proxy-Admin-Key when configured
        assert client.get("/stats").status_code == 401
        assert client.get("/stats", headers={"X-Proxy-Admin-Key": "admin-secret"}).status_code == 200
        assert client.post("/admin/reload", headers={"X-Proxy-Admin-Key": "admin-secret"}).status_code == 200
