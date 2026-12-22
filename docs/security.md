# Security

This describes what is implemented, how to configure it safely, and the known gaps.
Read `runtime-design.md` → "Windows limitations" before deploying.

## Desktop folder bridge

Server sessions can ask the desktop app for files in folders the developer shared
(`backend/app/claude/computer.py`, `desktop/src/pc/`). A request for any other path is shown to the
developer as unshared; protected system and credential folders are refused without asking.
The server policy allows these tool calls
without a web approval because the app does its own checks and asks in a native dialog that neither
the server nor the page can answer. Requests go only to a connection that asked for them, one window
claims each, and only that connection's answer is accepted. File contents returned this way are
stored in `session_events` like any tool result.

## Authentication

| Mode | `AUTH_MODE` | How identity is established | Use |
|---|---|---|---|
| Password sign-in | `dev` | `POST /api/v1/auth/dev-token {username, password}` returns an HMAC-SHA256 signed token (`AUTH_SECRET_KEY`, expiry `DEV_TOKEN_TTL_MINUTES`). Passwords are stored as scrypt hashes. Rate limited per IP and per username. Changing a password does not revoke tokens already issued. | Local development. Refused when `ENVIRONMENT=production`. |
| Authorize server | `sso` | The API calls the Laconic authorize server: `POST /lcn-sso/auth/login`, `POST /lcn-sso/auth/sign-up`, `POST /lcn-sso/auth/verify/otp`, and `POST /lcn-sso/auth/resend-otp/email`, with `SSO_APPLICATION_CODE`. A sign-in or registration that is not verified yet returns `otp_required` and no token. The API then checks the RS256 access token against `SSO_JWKS_URL`. The user is matched by `external_subject`, then email, then username, and the authorize-server id is stored on first match. Registration creates a developer account with Claude access pending. | The same authorize server PMS uses. The browser calls this API, not the authorize server. |
| Trusted header | `trusted_header` | Apache sets `X-Remote-User` (and optionally `X-Remote-Email`). The backend accepts the header **only** when the TCP peer is in `TRUSTED_PROXY_IPS`; uvicorn runs with `proxy_headers=False` so the peer address cannot be spoofed with `X-Forwarded-For`. | Behind Apache. |

Browsers cannot set headers on WebSockets, so a dev token may also be passed as
`?access_token=` on WebSocket URLs only.

Inactive users are rejected on every request. Each user has a request rate limit
(`RATE_LIMIT_PER_MINUTE`, Redis window).

## Authorization (RBAC)

Roles are rows in `roles` with a permission list; users can have several roles.

| Permission | SUPER_ADMIN | INFRA_ADMIN | DEVELOPER | AUDITOR |
|---|:-:|:-:|:-:|:-:|
| `coding:use` — own workspace, projects, files, sessions, terminal, git | ✓ | ✓ | ✓ | |
| `users:read` — list/view users | ✓ | ✓ | | ✓ |
| `users:write`, `roles:assign` — create/update users and departments, assign roles | ✓ | | | |
| `workspaces:read_all` — list all workspaces | ✓ | ✓ | | ✓ |
| `workspaces:manage` — quotas, backups/restore, GitHub App installations | ✓ | ✓ | | |
| `usage:read_all` — organisation usage | ✓ | ✓ | | ✓ |
| `admin:dashboard` | ✓ | ✓ | | ✓ |
| `audit:read` — audit logs | ✓ | | | ✓ |
| `runtime:manage` | ✓ | ✓ | | |

Every authenticated user can read their own profile and usage.

(Authoritative mapping: `ROLE_PERMISSIONS` in `backend/app/models/enums.py`.)

**Workspace isolation in the data model**: every workspace, project, session, file and
approval lookup is filtered by the caller's user id. Composite foreign keys
(`projects(workspace_id, owner_id) → workspaces(id, owner_id)` and
`coding_sessions(project_id, workspace_id) → projects(id, workspace_id)`) make it impossible to
store a session or project that points at another developer's workspace. A normal developer
request for someone else's resources returns 404, not 403. An administrator with `users:read`
can open that user's projects, sessions, estimated session cost, and stored chat history.
Chat access is read-only and each read is written to the audit log. There is still no admin
endpoint that lists or downloads another developer's project files.

## Secrets

| Secret | Where it lives | Who can see it |
|---|---|---|
| Users' Claude API keys | Encrypted files under `SECRETS_DIR`, written when an admin sets the key in Admin → Users; never in PostgreSQL (only the last four characters), never returned, never given to Claude Code | LiteLLM (`laconic_byok.py`), per request |
| Laconic API keys (`lcn_…`) | SHA-256 and a short prefix on `users`. The raw key is returned once to the admin who generated it | The user, who sends it to the Laconic LLM proxy |
| LiteLLM master key | `.env` | Backend (admin calls to LiteLLM) and LiteLLM |
| Per-user LiteLLM virtual keys | `EncryptedFileSecretStore` (Fernet, `SECRETS_DIR`); `api_identities.secret_ref` holds only a `secret://` reference | Backend; the user's own Claude Code process (environment) |
| GitHub App private key | PEM file at `GITHUB_APP_PRIVATE_KEY_PATH` | Backend |
| GitHub installation tokens | Memory only (cached until shortly before expiry); passed to `git` via `GIT_CONFIG_*` environment variables, never on the command line or in `.git/config` | Backend, short-lived git processes |
| Database / Redis passwords | `.env` | Backend |

No raw Claude key or LiteLLM token is stored in PostgreSQL. The Laconic API key is the exception that is shown once, at generation, and only its hash is kept. `.env` is gitignored; `.env.example` contains placeholders only.

The Claude Code CLI receives a scrubbed environment: every variable not on an allowlist is
blanked, then only `ANTHROPIC_BASE_URL` (LiteLLM) and `ANTHROPIC_AUTH_TOKEN` (the user's virtual key)
are set. Unit tests assert that database, Redis, master and provider credentials do not reach it.

Git runs with `GIT_CONFIG_NOSYSTEM=1`, `GIT_CONFIG_GLOBAL` pointing at an empty file and
`GIT_TERMINAL_PROMPT=0`, so the server account's credential helpers are never used.

## LiteLLM gateway controls

Every developer gets their own virtual key (`/key/generate`) with `user_id`, allowed models
(`CLAUDE_ALLOWED_MODELS`), max budget (the user's monthly budget or
`LITELLM_DEFAULT_USER_BUDGET_USD`), budget duration, RPM and TPM limits. LiteLLM enforces these on
every model call. The live integration test verifies budget and RPM metadata, and that forged keys
and disallowed models are rejected. If LiteLLM is unreachable, agent turns fail; there is **no
fallback to calling Anthropic directly**.

Budget checks in the backend (monthly usage from `usage_records` vs. budget) refuse new prompts when
the budget is exhausted and emit alerts at the thresholds in `BUDGET_ALERT_THRESHOLDS`.

## Claude Code permissions

See `runtime-design.md` → "Permissions". In short: Claude Code's permission checks are never
disabled, `bypassPermissions` cannot be selected, a `PreToolUse` hook denies policy violations
(and blocks if it fails), destructive commands always require a developer's approval, project
settings files are not loaded, and the policy file denies privilege escalation, registry,
service, network-configuration, credential-store and environment-dumping commands.

## File access

All file paths from users and from agent tool inputs are resolved by `SandboxPath.resolve`
against the project directory. Rejected: absolute paths, drive letters, UNC and device paths,
`..`, alternate data streams and invalid characters, reserved device names (`CON`, `NUL`, ...),
trailing dots/spaces, and anything whose real path (after following symlinks/junctions) is
outside the project. Deletes move files to the workspace `.trash`. Backup restore extracts zip
files with the same checks (no zip-slip).

## Audit log

Recorded actions include: `auth.login`, `auth.logout`, `user.create`, `user.update`, `user.activate`, `user.deactivate`,
`user.profile_update`, `department.create`, `workspace.create|start|stop|update_limits|backup|restore`,
`project.create|update|delete`, `file.write|create|upload|mkdir|rename|delete`,
`session.create|message|stop|resume`, `permission.approve|deny`, `terminal.exec`,
`git.init|branch.create|commit|push`, `github.installation.register|repository.link|clone|pull_request.create`,
`usage.budget_alert`.

Each entry stores actor, action, resource, status, IP address, user agent, request id and a
`details` object passed through `redact()` (sensitive keys and token-shaped values replaced by
`[REDACTED]`). **Prompt and file contents are never written to audit logs** (only lengths and paths).
Terminal commands are stored redacted and truncated to 500 characters.

Agent conversation content is stored in `session_events` (so the developer can replay their own
session); tool inputs/results there are redacted and size-limited. Access is limited to the
session owner.

## HTTP hardening

* Error responses use one envelope and never include stack traces or internal paths.
* Security headers: `X-Content-Type-Options: nosniff`, `Cache-Control: no-store`, request id.
* CORS limited to `CORS_ORIGINS`.
* Upload size limit (`MAX_UPLOAD_BYTES`), file read limit (`MAX_FILE_READ_BYTES`).
* WebSocket client frames count against the user's rate limit; prompts are limited to 100,000
  characters; malformed or unknown frames are rejected.

## Production checklist

The settings validator refuses to start with `ENVIRONMENT=production` unless
`AUTH_MODE` is not `dev`, `RUNTIME_REQUIRE_ISOLATION=true`, and `AUTH_SECRET_KEY` has at least
32 characters. In addition:

1. Implement and deploy an `isolated` runtime provider (required before agent tools can run).
2. Put the API behind Apache with TLS; set `TRUSTED_PROXY_IPS` to Apache's address only and bind
   the API to `127.0.0.1`.
3. Run the API and LiteLLM under dedicated, non-administrator service accounts.
4. Restrict `SECRETS_DIR`, `.env` and the GitHub private key to those service accounts (NTFS ACLs).
5. Back up `SECRETS_ENCRYPTION_KEY` separately from the encrypted secret files.
6. Bind LiteLLM to `127.0.0.1` (the start script does) so only the backend and agents reach it.

## Known gaps

* `process` isolation only (see runtime-design.md): not a security boundary between developers.
* Dev-token mode has no passwords.
* No antivirus/DLP scanning of uploads.
* Approval decisions are made by the session owner; there is no second-person approval.
