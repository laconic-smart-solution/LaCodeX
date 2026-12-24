# Frontend integration guide

Everything a UI needs to drive the backend. The frontend is not part of this repository.
Schemas: `/api/v1/docs` and [openapi.json](openapi.json). Errors: [api-documentation.md](api-documentation.md#errors).

## 1. Login

* **Development** (`AUTH_MODE=dev`): `POST /api/v1/auth/dev-token {"username","password"}` → `access_token`.
  Send `Authorization: Bearer <token>` on REST calls and `?access_token=<token>` on WebSocket URLs.
* **Production** (`AUTH_MODE=trusted_header`): the browser talks to Apache, which authenticates
  through SSO and forwards `X-Remote-User`. The UI sends no token. Use same-origin URLs.
* After login call `GET /users/me` for the profile, `roles` and `permissions`, and show admin screens
  only when the relevant permission is present. The server enforces permissions regardless.

## 2. Main screens and endpoints

| Screen | Calls |
|---|---|
| Workspace home | `GET /workspaces/me/status`, `GET /projects`, `GET /usage/me` |
| Project | `GET /files/tree`, `GET /sessions?project_id=…`, git status |
| Editor | `GET /files/content` (keep `etag`), `PUT /files/content` with `if_match` → on `ETAG_MISMATCH` reload or offer a merge |
| Chat / agent | `POST /sessions`, WebSocket `/agent/{id}`, approvals |
| Terminal | WebSocket `/terminal/{id}` |
| Usage | `GET /usage/me`, `GET /usage/history` |
| Admin | `/admin/*` (dashboard, users, workspaces, usage, audit logs) |

## 3. Agent WebSocket

```
ws(s)://<host>/api/v1/agent/{session_id}?access_token=<token>&after_sequence=<last seen sequence>
```

### Connection sequence

1. Server sends `{"type":"ws.connected","data":{"session_id","status","after_sequence"}}`.
2. Server replays every persisted event with `sequence > after_sequence`, in order.
3. Server sends `{"type":"ws.replay_complete","data":{"last_sequence":N}}`.
4. Live events follow. If the server notices a gap in live delivery it backfills from the database,
   so the client sees each persisted sequence exactly once, in order.

Store the highest `sequence` you have rendered; on reconnect pass it as `after_sequence`. Reconnect
with exponential backoff (for example 0.5 s → 10 s). On first open of a session use `after_sequence=0`
to rebuild the transcript.

Close codes: `4401` unauthenticated, `4403` no coding permission, `4404` session not found (or not
yours), `4429` rate limited, `1011` server error. Before closing, the server sends a `ws.error`
frame with `code` and `message`.

### Client → server frames

| Frame | Reply |
|---|---|
| `{"type":"user_message","content":"…"}` | `{"type":"ws.ack","data":{"for":"user_message","command_id":"…"}}` |
| `{"type":"approval_decision","approval_id":"…","decision":"approve"\|"deny","message":"optional"}` | `ws.ack` with `approval_id` and new `status` |
| `{"type":"interrupt"}` | `ws.ack` |
| `{"type":"stop"}` | `ws.ack` |
| `{"type":"ping"}` | `{"type":"ws.pong","data":{}}` |

Errors in handling a frame produce `{"type":"ws.error","data":{"code","message","details"}}` and
the connection stays open (`CREDIT_EXHAUSTED`, `BUDGET_EXCEEDED`, `APPROVAL_PENDING`, `SESSION_STOPPED`, `BAD_FRAME`,
`RATE_LIMITED`, …). Everything is also available over REST, so a UI may use REST for commands and
the WebSocket only for events.

### Event envelope (server → client)

```json
{
  "event_id": "8c5d…",
  "session_id": "1f2e…",
  "sequence": 42,
  "type": "assistant_message",
  "data": { … },
  "created_at": "2026-12-10T08:51:36.768575+00:00",
  "ephemeral": false
}
```

`sequence` is `null` and `ephemeral` is `true` for `text_delta`: those are streamed live only and
never replayed. The complete text always arrives afterwards in `assistant_message`, so after a
reconnect simply drop partial text and render the persisted message.

### Event types

| `type` | `data` | UI |
|---|---|---|
| `user_message` | `content`, `command_id` | Show the prompt (also echoes prompts sent from another tab) |
| `session_status` | `status`, `previous`?, `resumed`?, `reason`? | Status badge. Values: `CREATED`, `INITIALIZING`, `RUNNING`, `WAITING_FOR_APPROVAL`, `COMPLETED`, `FAILED`, `STOPPED` |
| `system` | `subtype`: `init` (`model`, `tools`, `permission_mode`), `status`, `budget_alert` (`threshold`, `message`), … | Mostly informational |
| `text_delta` | `text`, `index`, `parent_tool_use_id` | Append to the in-progress assistant bubble |
| `assistant_message` | `content`, `message_id`, `model`, `parent_tool_use_id` | Final assistant text (replace the streamed bubble) |
| `thinking` | `text` | Optional collapsible "thinking" |
| `tool_call` | `tool_use_id`, `name`, `input` (redacted), `parent_tool_use_id` | Tool card (e.g. Bash command, file path) |
| `tool_status` | `tool_use_id`, `name`, `status`: `running`/`completed`/`failed` | Spinner / result state |
| `tool_result` | `tool_use_id`, `name`, `is_error`, `content` (redacted, truncated) | Tool output |
| `permission_request` | `approval_id`, `tool_name`, `tool_use_id`, `tool_input`, `risk_level` (`low`…`critical`), `reason`, `expires_at` | **Approval dialog** with Approve / Deny |
| `permission_resolved` | `approval_id`, `status` (`APPROVED`, `DENIED`, `EXPIRED`, `CANCELLED`), `decided_by` | Close the dialog |
| `file_changed` | `path` (project-relative), `tool`, `change`: `created`/`modified` | Refresh the file tree / open editor tab |
| `usage` | `input_tokens`, `output_tokens`, `cache_read_tokens`, `cache_creation_tokens`, `estimated_cost_usd`, `cost_source`, `models` | Update usage counters (cost is an estimate) |
| `session_completed` | `subtype`, `is_error`, `num_turns`, `duration_ms`, `stop_reason`, `result`, `estimated_cost_usd`, `permission_denials`, `errors`? | End of a turn |
| `error` | `code` (`RUNTIME_ERROR`, `ASSISTANT_ERROR`, `BUDGET_ALERT`, …), `message` | Error banner |

`parent_tool_use_id` is set for output of sub-agents (`Task` tool); nest it under that tool card.

### Typical turn

```
user_message → session_status(INITIALIZING→…→RUNNING) → system(init)
→ text_delta* → assistant_message → tool_call → tool_status(running)
→ [permission_request → session_status(WAITING_FOR_APPROVAL) → permission_resolved → session_status(RUNNING)]
→ tool_result → tool_status(completed) → file_changed → … → session_completed → usage → session_status(COMPLETED)
```

Only one prompt runs at a time per session; further prompts are queued in order. While an approval
is pending, new prompts are refused with `APPROVAL_PENDING`.

## 4. Approvals

Show `permission_request` prominently with `tool_name`, the command or file path from
`tool_input`, `risk_level` and `reason`. High-risk requests (`git push`, deletes) deserve a
stronger warning. Decide with the WebSocket frame or `POST /sessions/{id}/approvals/{approval_id}`.
Unanswered requests expire at `expires_at` (treated as deny). `GET /sessions/{id}/approvals?status=PENDING`
recovers pending dialogs after a page reload.

## 5. Terminal WebSocket

```
ws(s)://<host>/api/v1/terminal/{session_id}?access_token=<token>
```

It runs **one command at a time** (no interactive shell). On connect the server sends
`{"type":"ready","data":{"cwd":"<project-slug>","allowed_programs":[…]}}`.

| Client frame | Meaning |
|---|---|
| `{"type":"exec","command":"pytest -q","timeout":120}` | Run a command in the project directory |
| `{"type":"input","data":"y\n"}` | Write to the running command's stdin |
| `{"type":"eof"}` | Close stdin |
| `{"type":"kill"}` | Kill the command and its process tree |
| `{"type":"ping"}` | → `{"type":"pong"}` |

| Server frame | Meaning |
|---|---|
| `{"type":"started","process_id","pid","command",…}` | Command started |
| `{"type":"output","data":"…"}` | stdout+stderr chunk (UTF-8) |
| `{"type":"output_truncated","limit_bytes":N}` | Output cap reached |
| `{"type":"exit","process_id","exit_code","timed_out",…}` | Command finished (always the last frame of a command) |
| `{"type":"killed"}` | Acknowledges `kill` |
| `{"type":"error","code","message"}` | `COMMAND_BLOCKED`, `COMMAND_NOT_ALLOWED`, `BUSY`, `QUOTA_EXCEEDED`, `RUNTIME_ISOLATION_REQUIRED`, … |

Pipes, redirection and `&&` are not supported; show `allowed_programs` as a hint. An xterm.js
view works if you render `output` frames and send typed lines as `exec`.

## 6. Session lifecycle in the UI

* `COMPLETED` = idle and ready for the next prompt.
* `STOPPED` / `FAILED`: show **Resume** when `GET /sessions/{id}` reports `resumable: true`
  (`POST /sessions/{id}/resume`), then send a prompt; the conversation continues where it was.
* `permission_mode` can be switched with `PATCH /sessions/{id}` (`default`, `acceptEdits`, `plan`).

## 7. Test data for UI development

With the backend running in dev mode:

```powershell
# Create users from the server console (the API's POST /users needs an existing SUPER_ADMIN)
cd backend
.venv\Scripts\python -m app.cli create-user --username admin --email admin@example.com --role SUPER_ADMIN
.venv\Scripts\python -m app.cli create-user --username alice --email alice@example.com --role DEVELOPER
```

Then set a password (`python -m app.cli set-password --username alice`) and sign in. Until an admin
sets that user's Claude API key in Admin → Users, sessions fail with an error event. Use the backend test fake (`tests/fakes.py`) for UI work
without a model (see developer-guide.md).
