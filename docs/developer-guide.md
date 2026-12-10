# Developer guide

## Repository layout

```
backend/
  app/
    api/            deps.py (auth, RBAC, services) and v1/ routers (one module per area, incl. ws.py)
    audit/          record_audit + RequestContext
    claude/         sessions, runner, runtime, permissions, events, translate, client (Agent SDK)
    core/           config, container (DI root), errors, logging, redis broker
    database/       engine/session, declarative base
    files/ github/ projects/ terminal/ usage/ users/ workspaces/   domain services
    litellm/        gateway client (virtual keys)
    models/         SQLAlchemy models + enums (roles, permissions, statuses)
    runtime/        RuntimeProvider, Windows Job Objects, command policy
    schemas/        Pydantic request/response models
    security/       auth providers, secret store, path sandbox, redaction
    cli.py          admin CLI (create-user, list-users)
    main.py         create_app()
  migrations/       Alembic (schema chosen with -x schema=…)
  tests/            unit, integration, performance, e2e (+ fakes.py, conftest.py)
  run.py            uvicorn entry point
agent-runtime/
  claude/system-prompt.md         appended to Claude Code's system prompt
  policies/command-policy.json    deny / destructive / safe command patterns, terminal allowlist
  execution/README.md             runtime provider contract
litellm/config.yaml               gateway models and settings
scripts/*.ps1                     setup, start, stop, test, backup
docs/                             this documentation
```

## Setup

```powershell
Copy-Item .env.example .env   # fill in DB/Redis; generate AUTH_SECRET_KEY and SECRETS_ENCRYPTION_KEY
.\scripts\setup.ps1 -Dev
```

Run the API in the foreground with `.\scripts\start.ps1 -Foreground` (or `cd backend; .venv\Scripts\python run.py`).
On Windows always start through `run.py`: it configures uvicorn the way the Agent SDK needs
(asyncio subprocess support, `websockets-sansio`, no proxy headers).

## Tests

```powershell
.\scripts\test.ps1                 # unit + integration
.\scripts\test.ps1 -Performance    # load/smoke (prints measurements)
.\scripts\test.ps1 -E2E            # real Claude Code CLI + real LiteLLM + local fake Anthropic API (~3 min)
.\scripts\test.ps1 -Live           # against the LiteLLM on :4000 (+ Anthropic when ANTHROPIC_API_KEY is set)
.\scripts\test.ps1 -All -Lint
```

| Suite | Uses | Notes |
|---|---|---|
| `tests/unit` | nothing external | Path sandbox, policies, auth, secrets, env scrubbing, redaction, translation, usage |
| `tests/integration` | PostgreSQL (schema `laconic_test`, dropped and re-migrated per run, truncated per test), Redis (isolated key prefix) for broker/WebSocket tests | Claude Code replaced by `FakeAgentClientFactory`, which yields real SDK message objects (scripted by prompt words: `write`, `bash`, `read`, `fail`, `slow`) through the real runner, permission, event and usage code |
| `tests/performance` | same as integration | Concurrent sessions, event sequencing under contention, API read load, Redis throughput, process spawn/kill |
| `tests/e2e` | Claude Code CLI bundled with the SDK, LiteLLM from `litellm\.venv` (started on a free port with a temporary config), `tests/e2e/fake_anthropic.py` | Proves the real path CLI → LiteLLM (virtual key) → upstream, streaming, Write tool approval, stop and resume. No Anthropic key or cost |
| `-m live` | running LiteLLM on `LITELLM_BASE_URL` | Virtual key issue, budget/RPM metadata, rejection of forged keys and disallowed models. Real model calls only when `ANTHROPIC_API_KEY` is configured in LiteLLM and `LACONIC_LIVE_TESTS=1` |

Do not point tests at the `laconic` schema: the fixtures drop and truncate their schema.

## Adding things

**An endpoint**: add a function to the router in `app/api/v1/<area>.py`, depend on `CurrentUser`
or `require(Permission.X)`, call a service, return a schema from `app/schemas`. Raise `AppError`
subclasses for errors (never `HTTPException`) so the envelope stays consistent. Write an audit record
for state changes. Add an integration test using the `client`/`api` fixtures.

**A table/column**: change `app/models`, then
`cd backend; .venv\Scripts\alembic revision --autogenerate -m "…"`, review the file (autogenerate
misses functional indexes and server defaults), `alembic upgrade head`, `alembic check`.

**An event type**: add it to `EventType` (`claude/events.py`), emit through
`ClaudeEventService.emit`, document it in `frontend-integration-guide.md`.

**A tool/command rule**: edit `agent-runtime/policies/command-policy.json` (deny > destructive > safe >
ask) and add a case to `tests/unit/test_policies.py`. `ToolPolicy` in `claude/permissions.py` decides per tool.

**A runtime provider**: implement `RuntimeProvider` (`runtime/provider.py`), register it in
`build_runtime_provider`, report its real `isolation_level`. See `agent-runtime/execution/README.md`.

## Conventions

* Async everywhere; one `AsyncSession` per request (`Depends(get_db)`), committed before the response.
  Background code (runner, sweeper) opens its own sessions via `container.database.session()`.
* Never log or audit prompts, file contents, tokens or keys. Use `redact()` for anything user-supplied.
* All filesystem access to project content goes through `SandboxPath`.
* Lint: `.venv\Scripts\python -m ruff check app tests migrations` (config in `pyproject.toml`).

## Working without a model

For UI work without an Anthropic key, create a container with `FakeAgentClientFactory`
(see `tests/conftest.py`). With the real CLI, LiteLLM must have a working upstream; the e2e
fake (`tests/e2e/fake_anthropic.py`) can serve as one (`uvicorn tests.e2e.fake_anthropic:app`,
then set LiteLLM's `api_base` for the models to it in a separate config). Neither is wired into
the production start scripts.
