# Laconic AI Workspace

Internal AI coding platform backend. Each developer gets a personal workspace with projects and
coding sessions driven by the **official Claude Code runtime** (through the Claude Agent SDK).
All model traffic goes through a **LiteLLM** gateway with per-developer keys, budgets and rate
limits. Built for **native Windows** with the existing PostgreSQL, Redis/Memurai, Python, Git and Apache.

> The frontend and SSO are not part of this phase. The local runtime does **not** isolate developers
> from each other at the OS level, so it is for development and pilots only. Production requires an
> isolated runtime provider; see [docs/runtime-design.md](docs/runtime-design.md).

## What's in here

| Path | Content |
|---|---|
| `backend/` | FastAPI app (REST `/api/v1`, WebSockets), SQLAlchemy models, Alembic migrations, tests |
| `agent-runtime/` | Claude Code system prompt, command policy, runtime provider contract |
| `litellm/` | LiteLLM gateway config and pinned requirements |
| `scripts/` | `setup.ps1`, `start.ps1`, `start-litellm.ps1`, `stop.ps1`, `test.ps1`, `backup.ps1` |
| `docs/` | Requirements, architecture, database, API, security, runtime, deployment, developer and frontend guides |
| `.env.example` | All configuration keys with placeholders |

## How to run (step by step, Windows)

You need: Python 3.12+ on `PATH` (3.14 tested), access to the existing PostgreSQL and Redis servers,
and Git. Everything else is installed by `run.bat` into project folders (`backend\.venv`,
`litellm\.venv`). Nothing is installed system-wide.

**Step 1: get the code** (skip if you already have it)

```powershell
git clone https://github.com/laconic-smart-solution/LaCodeX.git
```

```powershell
cd LaCodeX
```

**Step 2: create `.env`.** The first run of `run.bat` copies `.env.example` to `.env` and stops.
Open `.env` and fill in:

| Key | Value |
|---|---|
| `DB_TYPE` | `postgres` or `oracle` |
| `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` | PostgreSQL database, or Oracle host, port, service name, and user |
| `REDIS_HOST`, `REDIS_PORT`, `REDIS_PASSWORD` | Your Redis / Memurai server |
| `AUTH_SECRET_KEY` | Output of `python -c "import secrets; print(secrets.token_urlsafe(48))"` |
| `SECRETS_ENCRYPTION_KEY` | Output of `python -c "import base64, os; print(base64.urlsafe_b64encode(os.urandom(32)).decode())"` |
| `LITELLM_MASTER_KEY` | `sk-` followed by a long random string |
| `LITELLM_DATABASE_URL` | Same database with `?schema=litellm`; URL-encode special characters in the password (`@` becomes `%40`) |
| (Claude API keys) | Not in `.env`. An admin sets each user's real Claude key in Admin → Users. See [the key flow](docs/lcn-api-key-flow.md) |

```powershell
.\run.bat
```

**Step 3: install** (first time only, takes several minutes). This installs packages, creates the
database tables and applies LiteLLM's schema. Later runs skip it unless a requirements file changed.

```powershell
.\run.bat install
```

**Step 4: create the first administrator** (once)

```powershell
cd backend
.venv\Scripts\python -m app.cli create-user --username admin --email admin@example.com --role SUPER_ADMIN
cd ..
```

It must run inside `backend\`. Add developers the same way with `--role DEVELOPER` (or later through
the API); `.venv\Scripts\python -m app.cli list-users` shows who exists.

**Step 5: start**

```powershell
.\run.bat
```

* A second window titled **LiteLLM gateway** opens on http://127.0.0.1:4000. It is ready after 1–3 minutes.
* The backend runs in the current window on http://127.0.0.1:8000. Press **Ctrl+C** to stop it,
  and close the LiteLLM window to stop the gateway.
* Use `.\run.bat backend` to start only the backend (for example when LiteLLM is already running).

**Step 6: check**

* Open http://127.0.0.1:8000/api/v1/docs (Swagger UI).
* Open http://127.0.0.1:8000/api/v1/health/ready. Every check should report `"ok": true` once LiteLLM is up.
* In Swagger, call `POST /api/v1/auth/dev-token` with your username and password, click **Authorize** and
  paste the token. Then try `GET /api/v1/users/me`.

From `cmd.exe` the commands are the same without the leading `.\`. The PowerShell scripts in
`scripts\` (`start.ps1`, `stop.ps1`, `backup.ps1`, …) remain available for background operation;
see [docs/deployment.md](docs/deployment.md).

## Tests

```powershell
.\scripts\test.ps1                # unit + integration (PostgreSQL schema laconic_test, Redis)
```

```powershell
.\scripts\test.ps1 -All -Lint     # + performance, e2e (real Claude Code + LiteLLM + fake model), live LiteLLM
```

## Documentation

* [Requirements and status](docs/requirements.md): what is done, partial, and not done
* [Architecture](docs/architecture.md)
* [Runtime design](docs/runtime-design.md): Claude Code process, permissions, terminal, Windows limitations
* [Security](docs/security.md)
* [Database design](docs/database-design.md)
* [API documentation](docs/api-documentation.md) and [OpenAPI snapshot](docs/openapi.json)
* [LCN Ping API docs](api-docs/) (Astro): `yarn --cwd api-docs build`
* [Installation Guide](installation-guide/) (Astro, English, Simplified Chinese, and Traditional Chinese): `yarn --cwd installation-guide build`
* [Frontend integration guide](docs/frontend-integration-guide.md): event contract and WebSocket frames
* [Frontend build plan and Antigravity prompt](docs/frontend-build-plan.md)
* [Deployment](docs/deployment.md)
* [Developer guide](docs/developer-guide.md)
