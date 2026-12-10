# Requirements and implementation status

Status legend: **Done** = implemented and covered by tests that were run; **Partial** = implemented
with stated gaps; **Not done** = not implemented in this phase.

## Scope of this phase

Backend only, native Windows, existing PostgreSQL/Redis/Python/Git/Apache. Out of scope (per the
brief): frontend, SSO, WSL, Docker, Nginx, Keycloak.

## Functional requirements

| # | Requirement | Status | Where / notes |
|---|---|---|---|
| F1 | Users with employee id, username, email, department, active flag | Done | `users`, `/users`, `/departments`, `app.cli` |
| F2 | Roles SUPER_ADMIN, INFRA_ADMIN, DEVELOPER, AUDITOR with permissions | Done | `roles`, `ROLE_PERMISSIONS`, `require()` |
| F3 | One personal workspace per developer, created automatically | Done | `workspaces.owner_id` unique; created with the user |
| F4 | Workspace lifecycle, quotas, CPU/memory limits | Partial | Start/stop/status; quota enforced for Files API writes only; CPU/memory limits applied to terminal commands only |
| F5 | Workspace backup and restore | Done | Zip backups (user and admin), safe restore |
| F6 | Projects inside the workspace | Done | CRUD; delete moves to trash |
| F7 | Claude coding sessions with the official Claude Code runtime via the Claude Agent SDK | Done | `app/claude`; verified with the real CLI in e2e |
| F8 | Streaming events to the client | Done | WebSocket with replay and gap backfill; REST event history |
| F9 | Tool permission approvals | Done | Hook + `can_use_tool`, approval requests, timeout; destructive commands always ask |
| F10 | Interrupt, stop, resume | Done | Resume from the Claude Code transcript (verified in e2e with the real CLI) |
| F11 | Permission modes | Done | `default`, `acceptEdits`, `plan`; `bypassPermissions` refused |
| F12 | LiteLLM gateway with per-user keys, budgets, rate limits | Done | Verified against a running LiteLLM (live test) |
| F13 | File browser/editor operations | Done | Tree, read/write with ETag, create, rename, delete, upload, download, search |
| F14 | Terminal | Partial | Command runner (one command at a time, allowlisted programs, no shell features); not an interactive PTY |
| F15 | Git operations | Done | init, status, diff, branches, commit, push |
| F16 | GitHub App integration (installations, repos, clone, push, PRs) | Partial | Implemented; tested only against a mocked GitHub API, not a real GitHub App |
| F17 | Usage tracking and budgets | Partial | Tokens per model from Claude Code results; cost is Claude Code's **estimate**; no reconciliation with LiteLLM spend or invoices yet |
| F18 | Admin dashboard, usage reports, audit log viewer | Done | `/admin/*` |
| F19 | Audit logging of security-relevant actions | Done | See security.md for the action list |
| F20 | Health/readiness | Done | `/health/live`, `/health/ready` |

## Non-functional requirements

| # | Requirement | Status | Notes |
|---|---|---|---|
| N1 | Native Windows + PowerShell | Done | Developed and tested on Windows 11, Python 3.14 |
| N2 | Use existing PostgreSQL/Redis without reinstalling | Done | Separate schemas; Redis key prefix |
| N3 | No secrets in code, git, DB, browser | Done | `.env` (gitignored), encrypted secret store, scrubbed agent env |
| N4 | No direct Anthropic fallback | Done | Gateway failure fails the turn |
| N5 | Developer isolation | Partial | Strong in the data model and APIs. **OS-level isolation of agent/terminal processes is not implemented** (local provider runs as the service account); production requires an `isolated` provider, enforced by `RUNTIME_REQUIRE_ISOLATION` |
| N6 | Horizontal scaling | Partial | Redis queues/leases/pub-sub allow several API processes; they must share workspace storage; not load-tested across hosts |
| N7 | Recovery after crash/restart | Done | Lease expiry sweeper, resumable transcripts |
| N8 | Performance | Done (smoke level) | Performance suite: 16 concurrent sessions, 300 concurrent events on one session, 200 concurrent API reads, Redis throughput, 20 concurrent processes |
| N9 | Tests: unit, integration, security, performance, e2e | Done | Security tests are part of the unit/integration suites (path traversal, policy, auth, env scrubbing, cross-user access) |
| N10 | Documentation | Done | This folder |

## Not done / next phase

1. `isolated` runtime provider (per-developer OS identity or VM, network egress control).
2. SSO integration through Apache (`trusted_header` mode exists, not tested with the real SSO).
3. Frontend.
4. Cost reconciliation with LiteLLM spend logs / provider invoices.
5. Interactive PTY terminal.
6. Verification with a real Anthropic API key (needs the key in `.env` and `scripts\test.ps1 -Live`).
7. Real GitHub App end-to-end test.
8. Event/audit retention jobs.
