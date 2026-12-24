# API documentation

* Base URL: `http://127.0.0.1:8000/api/v1` (behind Apache in production).
* Interactive docs (Swagger UI): `/api/v1/docs`; OpenAPI JSON: `/api/v1/openapi.json`.
  A snapshot is committed as [`openapi.json`](openapi.json) and is the authoritative reference
  for request/response schemas (70 REST paths, 88 operations).
* WebSockets: `/api/v1/agent/{session_id}` and `/api/v1/terminal/{session_id}`; see
  [frontend-integration-guide.md](frontend-integration-guide.md).
* JSON everywhere; timestamps are ISO 8601 UTC; ids are UUIDs; money is a decimal string.

## Authentication

```http
Authorization: Bearer <token>
```

In `AUTH_MODE=dev`, get a token with:

```http
POST /api/v1/auth/dev-token
{"username": "alice", "password": "<password>"}

200 {"access_token": "…", "token_type": "bearer", "expires_at": 1796900000}
```

In `AUTH_MODE=trusted_header`, no token is needed: Apache sets `X-Remote-User`.

## Errors

Every error has the same shape and an `X-Request-ID` response header:

```json
{"error": {"code": "NOT_FOUND", "message": "Project not found", "details": null, "request_id": "4f0c…"}}
```

| HTTP | `code` values |
|---|---|
| 400 | `BAD_REQUEST`, `INVALID_PATH` |
| 401 | `UNAUTHENTICATED` |
| 403 | `FORBIDDEN`, `COMMAND_BLOCKED`, `COMMAND_NOT_ALLOWED`, `TERMINAL_DISABLED`, `GITHUB_FORBIDDEN` |
| 404 | `NOT_FOUND` (also returned for resources owned by someone else) |
| 409 | `CONFLICT`, `ETAG_MISMATCH`, `NOT_RESUMABLE`, `SESSION_STOPPED`, `APPROVAL_PENDING`, `GIT_ERROR`, `NOT_A_REPOSITORY` |
| 422 | `VALIDATION_FAILED` (`details` lists field errors), `BINARY_FILE` |
| 402 | `CREDIT_EXHAUSTED` |
| 429 | `RATE_LIMITED`, `QUOTA_EXCEEDED`, `BUDGET_EXCEEDED` |
| 503 | `SERVICE_UNAVAILABLE`, `RUNTIME_BUSY`, `RUNTIME_ISOLATION_REQUIRED`, `GATEWAY_UNAVAILABLE`, `GATEWAY_NOT_CONFIGURED`, `GATEWAY_ERROR`, `GITHUB_NOT_CONFIGURED`, `GITHUB_UNAVAILABLE`, `GITHUB_ERROR`, `GIT_TIMEOUT` |

List endpoints return `{"items": [...], "total": N}` and accept `limit`/`offset` where documented.

## Endpoints

Permission column: `auth` = any authenticated active user; `coding` = `coding:use`; others are
permission names from [security.md](security.md).

### Health and auth

| Method | Path | Perm | Description |
|---|---|---|---|
| GET | `/health/live` | — | Liveness |
| GET | `/health/ready` | — | PostgreSQL, Redis, LiteLLM, Claude Code CLI checks (503 when a dependency is down) |
| POST | `/auth/dev-token` | — | Dev mode only: sign in with `username` and `password` |
| POST | `/users/me/password` | signed in | Change own password |
| PUT | `/users/{id}/password` | `users:write` | Set another user's password |
| PUT, DELETE | `/users/{id}/claude-key` | `users:write` | Set or remove that user's real Claude API key. Stored encrypted; the response is only the last four characters |
| POST | `/users/me/lcn-key` | signed in | Generate your own Laconic API key. The raw `lcn_…` key is returned once; PostgreSQL stores only its SHA-256 and a prefix |
| POST | `/users/{id}/lcn-key` | `users:write` | Generate a Laconic API key for another user. The raw key is returned once |
| GET | `/ping` | LCN API key | Returns `{"message":"Pong"}`. Send the key as `x-api-key` or `Authorization: Bearer`. Documented in `api-docs/` |
| POST | `/auth/logout` | auth | Audit a logout |

### Users and departments

| Method | Path | Perm | Description |
|---|---|---|---|
| GET / PATCH | `/users/me` | auth | Own profile (display name, profile JSON) |
| GET | `/users?search&department&active&limit&offset` | `users:read` | List users |
| POST | `/users` | `users:write` | Create a user with roles; also provisions their workspace |
| GET | `/users/{id}` | `users:read` (or self) | User details |
| PATCH | `/users/{id}` | `users:write` | Update profile, department, roles, active flag, monthly budget |
| GET / POST | `/departments` | auth / `users:write` | List / create departments |

### Workspace (always the caller's own)

| Method | Path | Description |
|---|---|---|
| GET | `/workspaces/me` | Workspace record |
| POST | `/workspaces/me/start` | Start (creates directories if missing) |
| POST | `/workspaces/me/stop` | Stop (409 `CONFLICT` while coding sessions are active) |
| GET | `/workspaces/me/status` | Status, storage used, quota |
| GET / POST | `/workspaces/me/backups` | List / create zip backups |

### Projects (`coding`)

| Method | Path | Description |
|---|---|---|
| POST | `/projects` | `{"name", "description"?, "instructions"?}` → 201 |
| GET | `/projects` | List own projects |
| GET / PATCH / DELETE | `/projects/{id}` | Details / update / delete (files move to `.trash`) |

### Coding sessions (`coding`)

| Method | Path | Description |
|---|---|---|
| POST | `/sessions` | `{"project_id", "title"?, "model"?, "permission_mode"?: "default"\|"acceptEdits"\|"plan", "initial_prompt"?}` → 201 `SessionOut` |
| GET | `/sessions?project_id&status&limit&offset` | List own sessions |
| GET | `/sessions/{id}` | `SessionOut` incl. token totals, estimated cost, `resumable` |
| PATCH | `/sessions/{id}` | `{"title"?, "permission_mode"?}` (mode change applies to the live runner) |
| POST | `/sessions/{id}/messages` | `{"content"}` → 202 `{"session_id", "command_id", "status"}`; output arrives as events |
| POST | `/sessions/{id}/interrupt` | Interrupt the current turn |
| POST | `/sessions/{id}/stop` | Stop the runner; status `STOPPED` |
| POST | `/sessions/{id}/resume` | Make a stopped/failed session usable again (continues the Claude Code transcript) |
| GET | `/sessions/{id}/events?after_sequence=N&limit=M` | Persisted events after a sequence (replay) |
| GET | `/sessions/{id}/approvals?status=PENDING` | Approval requests |
| POST | `/sessions/{id}/approvals/{approval_id}` | `{"decision": "approve"\|"deny", "message"?}` |

### Files (`coding`; `path` is always relative to the project root)

| Method | Path | Description |
|---|---|---|
| GET | `/files/tree?project_id&path&depth&include_hidden` | Directory tree |
| GET | `/files/metadata?project_id&path` | Size, mtime, etag, type |
| GET | `/files/content?project_id&path` | `{"path", "content", "etag", …}` (text only, `MAX_FILE_READ_BYTES`) |
| PUT | `/files/content` | `{"project_id", "path", "content", "if_match"?, "create_only"?}` — `if_match` gives optimistic locking (`ETAG_MISMATCH`) |
| POST | `/files` | `{"project_id", "path", "type": "file"\|"directory", "content"?}` |
| POST | `/files/rename` | `{"project_id", "from_path", "to_path"}` |
| DELETE | `/files?project_id&path&recursive` | Move to trash (`recursive=true` for non-empty directories) |
| POST | `/files/upload` | multipart: `project_id`, `directory`, `overwrite`, `file` |
| GET | `/files/download?project_id&path` | File download |
| GET | `/files/search?project_id&q&regex&path&glob&max_results` | Name and content search |

### Git and GitHub (`coding` unless noted)

| Method | Path | Description |
|---|---|---|
| GET | `/github/connections` | Registered GitHub App installations |
| POST | `/github/connections` | `workspaces:manage`: register an installation (org must be in `GITHUB_ALLOWED_ORGS`) |
| GET | `/github/connections/{id}/repositories` | Repositories the installation can access |
| POST | `/projects/{id}/repository` | Link a repository and clone it into the project |
| POST | `/projects/{id}/git/init` | `git init` |
| GET | `/projects/{id}/git/status`, `/git/diff` | Status / diff |
| GET / POST | `/projects/{id}/git/branches` | List local+remote / create branch |
| POST | `/projects/{id}/git/commit` | Stage and commit (author = the developer) |
| POST | `/projects/{id}/git/push` | Push using a short-lived installation token |
| POST | `/projects/{id}/pull-requests` | Open a pull request |

GitHub endpoints return `GITHUB_NOT_CONFIGURED` until `GITHUB_APP_ID` and
`GITHUB_APP_PRIVATE_KEY_PATH` are set. They are covered by tests with a mocked GitHub API only.

### Usage

| Method | Path | Perm | Description |
|---|---|---|---|
| GET | `/pricing` | public | Text, plans and prices of the pricing page |
| PUT | `/admin/pricing/{page\|plans\|enterprise\|credit}` | `users:write` | Replace one section of the pricing page. Plan prices and credit limits are also what checkout uses |
| GET | `/usage/credit` | auth | Credit balance (top-ups minus usage since the first top-up) and whether it has run out |
| GET | `/usage/me` | auth | Today / month-to-date tokens and estimated cost, budget status |
| GET | `/usage/history?since&until&session_id&limit&offset` | auth | Own usage records |

### Administration

| Method | Path | Perm | Description |
|---|---|---|---|
| GET | `/admin/dashboard` | `admin:dashboard` | Counts of users, workspaces, active sessions; month usage |
| GET | `/admin/users` | `users:read` | Users with usage |
| GET | `/admin/users/{id}` | `users:read` | User details |
| GET | `/admin/users/{id}/activity` | `users:read` | Project count, session count, and estimated session cost |
| GET | `/admin/users/{id}/projects` | `users:read` | That user's projects |
| GET | `/admin/users/{id}/sessions` | `users:read` | That user's sessions, including estimated cost |
| GET | `/admin/users/{id}/sessions/{session_id}` | `users:read` | One session owned by that user |
| GET | `/admin/users/{id}/sessions/{session_id}/events` | `users:read` | Read-only stored chat history. The read is audited |
| GET | `/admin/workspaces` | `workspaces:read_all` | All workspaces |
| PATCH | `/admin/workspaces/{id}` | `workspaces:manage` | Quota, CPU, memory limits |
| POST | `/admin/workspaces/{id}/backups` | `workspaces:manage` | Back up a workspace |
| POST | `/admin/workspaces/{id}/restore` | `workspaces:manage` | Restore a backup (overwrites files) |
| GET | `/admin/usage` | `usage:read_all` | Usage by user, model and day |
| GET | `/admin/audit-logs?action&actor_id&resource_type&since&limit&offset` | `audit:read` | Audit log |

## Example: a complete coding round trip

```bash
TOKEN=$(curl -s -X POST localhost:8000/api/v1/auth/dev-token -H 'content-type: application/json' \
  -d '{"username":"alice","password":"<password>"}' | jq -r .access_token)
H="Authorization: Bearer $TOKEN"
P=$(curl -s -X POST localhost:8000/api/v1/projects -H "$H" -H 'content-type: application/json' \
  -d '{"name":"Demo"}' | jq -r .id)
S=$(curl -s -X POST localhost:8000/api/v1/sessions -H "$H" -H 'content-type: application/json' \
  -d "{\"project_id\":\"$P\"}" | jq -r .id)
curl -s -X POST localhost:8000/api/v1/sessions/$S/messages -H "$H" -H 'content-type: application/json' \
  -d '{"content":"Create hello.py that prints hello"}'
# Follow events live over ws://localhost:8000/api/v1/agent/$S?access_token=$TOKEN,
# or poll: GET /sessions/$S/events?after_sequence=0
# When a permission_request event arrives:
curl -s -X POST localhost:8000/api/v1/sessions/$S/approvals/<approval_id> -H "$H" \
  -H 'content-type: application/json' -d '{"decision":"approve"}'
```
