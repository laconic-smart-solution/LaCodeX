# Deployment (native Windows, PowerShell)

No WSL, Docker, Nginx or Keycloak. Existing PostgreSQL, Redis/Memurai, Python, Git and Apache
are used as they are.

## Prerequisites

| Component | Version tested | Notes |
|---|---|---|
| Windows | 11 (10.0.26300) | Server: Windows Server 2022+ expected to work, not tested |
| Python | 3.14.2 | Existing installation; each component gets its own venv |
| PostgreSQL | 18.4 (existing server) | Database `laconic_ai_workspace`; the API creates schemas `laconic` and `litellm` through migrations |
| Redis | 8.2.7 (Memurai-compatible API) | Existing server; password auth |
| Git for Windows | any recent | Used by the git/GitHub features and by Claude Code |
| Claude Code CLI | bundled with `claude-agent-sdk` 0.2.190 (`claude.exe` 2.1.337) | No separate install needed; `CLAUDE_CLI_PATH` can point to another CLI |
| `pg_dump` | from a local PostgreSQL client install | Only for `scripts\backup.ps1` |

Recommended: enable Win32 long paths (`HKLM\SYSTEM\CurrentControlSet\Control\FileSystem\LongPathsEnabled = 1`,
then restart). Claude Code stores transcripts at paths about twice as long as the project path, and
`node_modules` trees easily pass 260 characters. The backend handles the transcript check without
it, but other file operations (Files API, backups) on paths over 260 characters fail when it is off.
This is a system setting; change it only with your administrator's approval.

## Steps

```powershell
# 1. Configuration
Copy-Item .env.example .env
notepad .env        # DB_*, REDIS_*, AUTH_SECRET_KEY, SECRETS_ENCRYPTION_KEY, LITELLM_*
```

```powershell
# 2. Virtual environments, dependencies, Prisma client, DB migrations (app + LiteLLM)
.\scripts\setup.ps1          # add -Dev for test/lint tools
```

```powershell
# 3. First administrator
cd backend
.venv\Scripts\python -m app.cli create-user --username admin --email admin@company.example --role SUPER_ADMIN
cd ..
```

```powershell
# 4. Start LiteLLM and the API (background; logs in var\logs)
.\scripts\start.ps1 -WithLiteLLM
```

```powershell
# 5. Check
Invoke-RestMethod http://127.0.0.1:8000/api/v1/health/ready
```

Stop with `.\scripts\stop.ps1` (`-KeepLiteLLM` to leave the gateway running).

## Processes and ports

| Process | Bind | Started by | Logs |
|---|---|---|---|
| API (uvicorn, `backend\run.py`) | `HOST:PORT`, default `127.0.0.1:8000` | `scripts\start.ps1` | `var\logs\backend.log(.err)` (JSON lines) |
| LiteLLM proxy | `127.0.0.1:4000` | `scripts\start-litellm.ps1` | `var\logs\litellm.log(.err)` |
| Claude Code CLI | none (talks to LiteLLM) | the API, one per active session | in the API log |

LiteLLM startup takes 1–3 minutes on this setup (Prisma engine preparation and a schema check). The
start script waits up to 7 minutes. `DISABLE_SCHEMA_UPDATE=true` is set for normal starts; run
`start-litellm.ps1 -MigrateOnly` after upgrading LiteLLM.

PID files are in `var\run`. To run as Windows services, wrap the same commands with the company's
service manager (for example NSSM or a scheduled task at startup) under dedicated non-administrator
accounts. That wrapper is not part of this repository.

## Apache

The existing Apache stays in front. Example reverse proxy (requires `mod_proxy`,
`mod_proxy_http`, `mod_proxy_wstunnel`):

```apache
ProxyPreserveHost On
ProxyPass        /api/v1/agent/    ws://127.0.0.1:8000/api/v1/agent/
ProxyPass        /api/v1/terminal/ ws://127.0.0.1:8000/api/v1/terminal/
ProxyPass        /api/v1/          http://127.0.0.1:8000/api/v1/
ProxyPassReverse /api/v1/          http://127.0.0.1:8000/api/v1/
ProxyTimeout 900
# Later, with SSO: authenticate here and forward the identity
# RequestHeader set X-Remote-User "%{REMOTE_USER}s"
# RequestHeader unset X-Remote-User early   (never trust a client-supplied value)
```

With `AUTH_MODE=trusted_header`, set `TRUSTED_PROXY_IPS` to the address Apache connects from
(`["127.0.0.1"]` when on the same host). This configuration has not been tested against the
company Apache in this phase.

## Configuration reference

All settings are in `backend/app/core/config.py` and documented in `.env.example`. Important:

| Setting | Default | Meaning |
|---|---|---|
| `ENVIRONMENT` | development | `production` enables strict validation |
| `DB_SCHEMA` | laconic | Application schema |
| `AUTH_MODE` | dev | `dev` or `trusted_header` |
| `WORKSPACES_ROOT`, `BACKUPS_ROOT`, `SECRETS_DIR` | `var\…` | Put these on a data drive with backups |
| `RUNTIME_REQUIRE_ISOLATION` | false | Must be true in production (blocks the local provider) |
| `CLAUDE_DEFAULT_MODEL`, `CLAUDE_ALLOWED_MODELS` | sonnet / sonnet, opus, haiku | Must match `litellm\config.yaml` model names |
| `CLAUDE_MAX_SESSIONS_PER_USER` | 3 | Concurrent active sessions per developer |
| `CLAUDE_MAX_CONCURRENT_RUNNERS` | 40 | Per API process |
| `DEFAULT_MONTHLY_BUDGET_USD` | 50 | Per-user budget unless set on the user |
| `LITELLM_RPM_LIMIT`, `LITELLM_TPM_LIMIT` | 60, 400000 | Per virtual key |

## Backups

`scripts\backup.ps1` writes `var\backups\<timestamp>\` with `pg_dump` custom-format dumps of the
`laconic` and `litellm` schemas plus zips of the workspaces and encrypted secrets. Keep
`SECRETS_ENCRYPTION_KEY` (in `.env`) in a separate, safe place: without it the secret files are useless,
and with it anyone holding the backup can decrypt them. Individual workspaces can also be backed up
and restored through the admin API.

## Upgrades

```powershell
.\scripts\stop.ps1
git pull
.\scripts\setup.ps1          # installs pinned deps, runs migrations
.\scripts\start.ps1 -WithLiteLLM
```

## Troubleshooting

| Symptom | Check |
|---|---|
| `/health/ready` shows `checks.gateway.ok = false` | LiteLLM running? `var\logs\litellm.log.err`; `LITELLM_MASTER_KEY` matches |
| Sessions fail with `ANTHROPIC_KEY_MISSING`, `GATEWAY_ERROR` or model errors | An admin set this user's Claude key in Admin → Users; model names match the config; LiteLLM was restarted after the update |
| `RUNTIME_ISOLATION_REQUIRED` | `RUNTIME_REQUIRE_ISOLATION=true` with the local provider (expected) |
| LiteLLM: "Unable to find Prisma binaries" | Rerun `scripts\setup.ps1` (runs `prisma generate`) |
| LiteLLM: `UnicodeEncodeError` | Scripts set `PYTHONUTF8=1`; set it when running LiteLLM by hand |
| Resume says `NOT_RESUMABLE` | The transcript under `<workspace>\.claude\projects\` was deleted |
