# Laconic External Multi-App Proxy Service

A standalone, streaming HTTP/HTTPS reverse proxy built for **LaCodeX** today and designed to onboard **additional internal apps** in the future via `apps.json`.

Every API call prints a live structured log line with the **app name** and **called times** (lifetime + today), writes daily rotating logs to `logs/proxy.log`, and persists counters in SQLite (`data/proxy_stats.db`).

---

## Quick Start (Windows)

1. *(Optional)* Copy `.env.example` to `.env` and set port / per-app secrets (`PROXY_KEY_LACODEX`, `PROXY_ADMIN_KEY`, etc.).
2. Double-click or run:

```bat
cd external-proxy
run.bat
```

`run.bat` automatically creates `.venv`, installs dependencies from `requirements.txt`, and starts the API proxy on `http://0.0.0.0:8090`. It also starts an authenticated HTTPS tunnel on port `8091` for desktop MCP sign-in. That tunnel is used only while the desktop app is open.

---

## Live Log Format (Every Call)

Every request prints to both the console window and `logs/proxy.log`:

```text
2026-12-11 17:35:12 | APP=lacodex | CALLED=1 (today=1) | POST /v1/messages -> anthropic | status=200 | 842ms | stream
2026-12-11 17:35:19 | APP=lacodex | CALLED=2 (today=2) | POST /v1/messages -> anthropic | status=200 | 1120ms | stream
2026-12-11 17:36:01 | APP=sample-app | CALLED=1 (today=1) | POST /v1/chat/completions -> openai | status=200 | 415ms
```

- API keys (`sk-ant-*`, `sk-*`, `lac_dev_*`, `Authorization`, `x-api-key`, `x-proxy-key`) are automatically scrubbed (`[REDACTED]`) before writing logs.
- Every response also includes headers:
  - `X-Proxy-App`
  - `X-Proxy-App-Call-Count`
  - `X-Proxy-App-Today-Count`

---

## How Apps Call the Proxy

### Option A: Path-based (recommended for LiteLLM / SDK `base_url`)

- Uses the app's `default_upstream` from `apps.json`:
  - `POST http://<proxy-host>:8090/apps/lacodex/v1/messages` → forwards to `https://api.anthropic.com/v1/messages`
- Or explicitly pick an allowed upstream:
  - `POST http://<proxy-host>:8090/apps/lacodex/litellm/v1/messages` → forwards to `http://127.0.0.1:4000/v1/messages`

### Option B: Header-based (`/v1/*`)

- `POST http://<proxy-host>:8090/v1/messages`
- Header: `X-Proxy-App: lacodex`
- Optional Header: `X-Proxy-Upstream: anthropic`

If `proxy_key_env` is set for the app in `.env`, include header:
- `X-Proxy-Key: <your-app-secret>`

---

## Onboarding a Future App (No Code Changes)

1. Edit `external-proxy/apps.json` and add your upstream (if new) and app entry:

```json
{
  "upstreams": {
    "anthropic": { "base_url": "https://api.anthropic.com", "timeout_seconds": 600 },
    "my-vendor": { "base_url": "https://api.vendor.com", "timeout_seconds": 120 }
  },
  "apps": {
    "lacodex": {
      "display_name": "LaCodeX Workspace",
      "enabled": true,
      "default_upstream": "anthropic",
      "allowed_upstreams": ["anthropic", "litellm"],
      "proxy_key_env": "PROXY_KEY_LACODEX",
      "rate_limit_per_minute": 180
    },
    "erp-bot": {
      "display_name": "ERP Assistant",
      "enabled": true,
      "default_upstream": "my-vendor",
      "allowed_upstreams": ["my-vendor"],
      "proxy_key_env": "PROXY_KEY_ERP_BOT",
      "rate_limit_per_minute": 120
    }
  }
}
```

2. Reload live without restarting (or restart `run.bat`):

```powershell
curl -X POST http://127.0.0.1:8090/admin/reload
```

---

## Monitoring Endpoints

- `GET /health` — Uptime, registered apps, and upstreams.
- `GET /stats` — Per-app `called_times`, `today_calls`, `success_calls`, `error_calls`, `avg_duration_ms`, and `last_called_at`.
- `GET /logs?app_name=lacodex&limit=50` — Recent call log entries stored in SQLite.

*(If `PROXY_ADMIN_KEY` is set in `.env`, pass `X-Proxy-Admin-Key: <key>` when calling `/stats`, `/logs`, or `/admin/reload`.)*

---

## Running Tests

```powershell
cd external-proxy
.\.venv\Scripts\pytest -v
```
