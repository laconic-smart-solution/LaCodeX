# Architecture

## Overview

```
 Browser (future frontend, not part of this repository)
   │  HTTPS REST /api/v1/*   +   WebSocket /api/v1/agent/{id}, /api/v1/terminal/{id}
   ▼
 [Apache — existing, unchanged; later the SSO layer setting X-Remote-User]
   ▼
 FastAPI backend (backend/, one process: uvicorn via run.py)
   ├── API layer         app/api/v1/*      auth deps, RBAC, validation, error envelope
   ├── Domain services   users, workspaces, projects, files, usage, github, audit
   ├── Claude integration app/claude/*     sessions, runner, permissions, events, usage
   ├── Runtime provider  app/runtime/*     workspace layout, process spawning, Job Objects
   └── Gateway client    app/litellm/*     per-user LiteLLM virtual keys
          │                        │                          │
          ▼                        ▼                          ▼
   PostgreSQL (existing)    Redis/Memurai (existing)    Claude Code CLI (one per active session,
   schema "laconic"         queues, leases, pub/sub,    started through the Claude Agent SDK,
   + schema "litellm"       rate limits                 cwd = the project directory)
                                                               │  ANTHROPIC_BASE_URL + user's virtual key
                                                               ▼
                                                   LiteLLM proxy (separate process, own venv)
                                                               │  ANTHROPIC_API_KEY (only here)
                                                               ▼
                                                        Anthropic API
```

## Components

| Component | Location | Responsibility |
|---|---|---|
| Settings | `app/core/config.py` | Typed configuration from `.env`; refuses unsafe production settings |
| Container | `app/core/container.py` | Builds and wires every service (dependency injection root); test doubles are injected here |
| Broker | `app/core/redis.py` | Redis access behind an interface: pub/sub, queues, leases, rate-limit windows. `InMemoryBroker` for tests |
| Database | `app/database/`, `app/models/` | SQLAlchemy 2 async models (15 tables), Alembic migrations |
| Auth | `app/security/auth.py` | `DevTokenAuthProvider` (HMAC tokens) and `TrustedHeaderAuthProvider` (future SSO via Apache) |
| Secrets | `app/security/secrets.py` | Fernet-encrypted file store; the database holds only `secret://` references |
| Path security | `app/security/paths.py` | All user-supplied paths are resolved inside one project directory |
| Audit | `app/audit/service.py` | Append-only audit records with redacted details |
| Runtime | `app/runtime/provider.py`, `winjob.py`, `policy.py` | Workspace layout, process spawning, Job Objects, command classification |
| Claude integration | `app/claude/` | See below |
| LiteLLM gateway | `app/litellm/gateway.py` | Issues/revokes per-user virtual keys, builds the agent's model environment |
| Files / Terminal / GitHub / Usage | `app/files`, `app/terminal`, `app/github`, `app/usage` | Domain services used by the routers |

The prompt suggested `repositories/` and `services/` top-level packages. The code is organised
by **domain package** instead (each package holds its service and queries). This keeps each
module's rules in one place; the layering (router → service → model) is the same.

## Claude integration services

| Service | File | Role |
|---|---|---|
| `ClaudeSessionService` | `claude/sessions.py` | Create/list/rename sessions; ownership checks |
| `ClaudeAgentService` | `claude/sessions.py` | Send message, interrupt, stop, resume, approval decisions; budget, capacity and isolation checks before dispatch |
| `ClaudeRuntimeService` | `claude/runtime.py` | Worker registration, command dispatch, runner leases, crash sweeper |
| `AgentRunner` | `claude/runner.py` | One per active session: owns a `ClaudeSDKClient`, consumes the session's command queue, translates SDK messages into events |
| `ClaudePermissionService` | `claude/permissions.py` | `PreToolUse` hook + `can_use_tool` callback, approval requests |
| `ClaudeEventService` | `claude/events.py` | Sequenced, persisted events published on Redis |
| `ClaudeUsageService` (`UsageService`) | `usage/service.py` | Usage records from Claude Code result messages, budgets, alerts |
| `MessageTranslator` | `claude/translate.py` | SDK message types → frontend event contract |

## Request flow: a prompt

1. `POST /sessions/{id}/messages` (or a `user_message` WebSocket frame).
2. `ClaudeAgentService.send_message` checks ownership, `CODING_USE` permission, monthly budget,
   runtime isolation requirement and per-user concurrent-session limit; writes an audit entry
   (length only, not the prompt); emits `user_message`; pushes a command onto the Redis list
   `session:{id}:commands`.
3. `ClaudeRuntimeService.ensure_runner` takes the Redis lease `session:{id}:owner`
   (`SET NX`, 30 s TTL, renewed every 10 s) and starts an `AgentRunner` if none is alive.
4. The runner issues/loads the user's LiteLLM virtual key, builds `ClaudeAgentOptions`
   (project `cwd`, scrubbed env, hooks, permission callback, model, system prompt append),
   opens `ClaudeSDKClient`, and sends the prompt.
5. SDK messages are translated to events, persisted with the next sequence number and
   published on `session:{id}:events`. WebSocket clients subscribed to that channel receive them.
6. On `ResultMessage` the runner records usage, updates session totals, checks budget
   thresholds and sets status `COMPLETED` (or `FAILED`/`STOPPED`).
7. The runner stays alive for follow-up prompts (same conversation) until the idle timeout
   (`CLAUDE_IDLE_TIMEOUT_SECONDS`), a stop command, or loss of its lease.

## Multi-worker behaviour

Commands, leases and events all go through Redis, so several API processes can share one
database and Redis. Only the lease holder runs a session; other processes just queue commands
and relay events. Control commands (interrupt, stop, approval decisions) are only sent when a
runner is alive, so a stale stop cannot kill the next run. The sweeper marks sessions whose
runner disappeared (lease expired) as `FAILED` with a resumable transcript.

Current limitation: the local provider runs the CLI on the same host as the API, so all API
processes must share the workspace storage root.

## Key decisions

* **Schemas**: application tables in `laconic`, LiteLLM in `litellm`, tests in `laconic_test`,
  all in the existing database. Nothing in `public` is touched.
* **No direct Anthropic fallback**: if LiteLLM is down, sessions fail with a gateway error.
* **Claude Code settings isolation**: `setting_sources=[]`, a per-workspace `CLAUDE_CONFIG_DIR`,
  and no inherited environment, so the server user's `~/.claude` and settings never apply.
* **Events before frontend**: the event contract (`docs/frontend-integration-guide.md`) is the
  interface to the future UI.
