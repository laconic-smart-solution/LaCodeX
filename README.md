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

## Quick start

```powershell
Copy-Item .env.example .env       # then fill in DB, Redis, keys (see comments in the file)
```

```powershell
.\scripts\setup.ps1 -Dev          # venvs, dependencies, Prisma client, migrations
```

```powershell
cd backend; .venv\Scripts\python -m app.cli create-user --username admin --email admin@example.com --role SUPER_ADMIN; cd ..
```

```powershell
.\scripts\start.ps1 -WithLiteLLM  # LiteLLM on 127.0.0.1:4000 (takes 1-3 min), API on 127.0.0.1:8000
```

Open http://127.0.0.1:8000/api/v1/docs. In dev mode get a token with
`POST /api/v1/auth/dev-token {"username": "admin"}`.

Model calls need `ANTHROPIC_API_KEY` in `.env`; it is passed only to the LiteLLM process.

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
* [Frontend integration guide](docs/frontend-integration-guide.md): event contract and WebSocket frames
* [Frontend build plan and Antigravity prompt](docs/frontend-build-plan.md)
* [Deployment](docs/deployment.md)
* [Developer guide](docs/developer-guide.md)
