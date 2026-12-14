# Local Claude Code ("On this computer") & Authenticated LLM Proxy — Operations & Compliance Guide

This guide documents the architecture, security controls, compliance gate, and optional outbound egress setup for **Local ("On this computer") Claude Code sessions** in Laconic AI Workspace.

---

## 1. Architecture Overview

```
Developer Computer (Laconic Desktop — Electron)
  ├── Renderer (React UI — /local/:sessionId)
  │     └── No API keys, no LiteLLM keys, no raw device tokens
  ├── Main Process (Policy Engine + safeStorage + Event Uploader)
  │     ├── Registers device (POST /api/v1/devices)
  │     ├── Obtains short-lived opaque device token (POST /api/v1/sessions/{id}/device-token)
  │     ├── Stores device token encrypted via Electron safeStorage
  │     ├── Enforces local tool/path/command policy before any edit or shell call
  │     └── Uploads redacted event batches (POST /api/v1/sessions/{id}/events)
  └── Isolated Utility Process (1 per active local session)
        └── @anthropic-ai/claude-agent-sdk (pinned version)
              └── ANTHROPIC_BASE_URL = https://<laconic-host>/api/v1/llm
              └── ANTHROPIC_AUTH_TOKEN = <opaque device token>
                            │
                            ▼ HTTPS + SSE streaming
Laconic Backend (FastAPI — /api/v1/llm/v1/messages)
  ├── Rejects LiteLLM master keys & unknown tokens
  ├── Verifies SHA-256 hash of opaque device token in PostgreSQL
  ├── Verifies user active, RBAC (local:sessions), claude_access_eligible == APPROVED
  ├── Enforces model allowlist, body size limit, rate limit, concurrency cap, monthly budget
  ├── Looks up server-side LiteLLM virtual key (never sent to desktop)
  ├── Streams SSE chunks live; cancels upstream immediately on client disconnect
  └── Records UsageRecord + AuditLog with secret redaction
                            │
                            ▼ Internal network
LiteLLM Gateway (127.0.0.1:4000) ──► Anthropic API (https://api.anthropic.com)
```

Server-hosted sessions (`location = "server"`) remain completely unchanged; the server runner and session sweeper skip `location = "local"` sessions.

External tools can call the same proxy with a Laconic API key (`lcn_…`) instead of a device token. The proxy hashes that key, loads the user, and LiteLLM still calls Anthropic with the real Claude key an admin stored for them. See [lcn-api-key-flow.md](lcn-api-key-flow.md).

---

## 2. Compliance & Regional Eligibility Gate (Mandatory Before Production)

> **Important:** Deploying technical infrastructure does **not** constitute Anthropic authorization for cross-border or restricted-region usage. Do not enable production Claude access for affected accounts until written confirmation is obtained from Anthropic (or an authorized cloud provider such as AWS Bedrock / Google Vertex AI) covering:
>
> 1. Whether your company's Thailand legal entity and employees/contractors located outside supported regions are permitted to use Anthropic API / Claude Code.
> 2. Whether routing through a company-owned proxy or Thailand cloud egress complies with Anthropic's Commercial Terms of Service and Supported Regions Policy.
> 3. Data handling, retention, and zero-data-retention (ZDR) terms applicable to code sent through the API.

### Explicit Per-User Eligibility Flag

Every user account carries `claude_access_eligible` (`PENDING` | `APPROVED` | `DENIED`, defaulting to `PENDING`).
- Eligibility is **never** inferred from client IP addresses.
- Device token issuance (`POST /api/v1/sessions/{id}/device-token`) and every LLM proxy request (`POST /api/v1/llm/v1/messages`, `POST /api/v1/llm/v1/messages/count_tokens`) verify `user.claude_access_eligible == 'APPROVED'`.
- When not `APPROVED`, the API returns HTTP `403` (`CLAUDE_ACCESS_NOT_ENABLED`) with the neutral message: `"Claude access is not enabled for this account/region"`.
- Revoking eligibility immediately revokes all active device tokens for that user.

### Managing Eligibility

Admins with `users:write` can set `claude_access_eligible` and an audit note (`claude_eligibility_note`) in **Admin → Users & Departments**, or via the backend CLI:

```powershell
cd backend
.\.venv\Scripts\python -m app.cli set-eligibility --username alice --status APPROVED --note "Compliance ticket #1234"
.\.venv\Scripts\python -m app.cli set-eligibility --username alice --status DENIED --note "Access suspended"
```

---

## 3. Device Token Lifecycle & Security Controls

- **Opaque tokens only:** Device tokens use the prefix `lac_dev_` and only their SHA-256 hash (`token_hash`) is persisted in `device_tokens`.
- **Short TTL:** Default `DEVICE_TOKEN_TTL_HOURS=12`.
- **OS-encrypted storage:** Electron Main Process persists tokens via `safeStorage.encryptString` and never sends raw tokens to the renderer process.
- **Immediate revocation:** Tokens are automatically revoked when:
  - A user revokes a device in **Profile → Connected devices** (`DELETE /api/v1/devices/{id}`)
  - A session is stopped or deleted (`POST /api/v1/sessions/{id}/stop`, `DELETE /api/v1/sessions/{id}`)
  - A user signs out (`POST /api/v1/auth/logout`)
  - An admin deactivates the user or changes `claude_access_eligible` away from `APPROVED`
- **Secret redaction:** `backend/app/security/redaction.py` scrubs `lac_dev_*`, `sk-ant-*`, bearer tokens, and PEM keys before writing audit logs or storing synced session events.
- **Shell output privacy:** By default (`LOCAL_EVENT_STORE_COMMAND_OUTPUT=false`), full terminal command stdout/stderr from local tool executions is omitted from persisted `SessionEvent` rows while retaining exit code and metadata.

---

## 4. Local Tool Policy (Enforced in Electron Main Process)

- Supported modes: `default` (ask before edits & commands), `plan` (read-only), and `acceptEdits` (auto-approve edits inside the chosen project folder; commands still ask).
- **`bypassPermissions` is never enabled** and is rejected/downgraded by `sanitizePermissionMode`.
- Hard-denied without approval option:
  - Protected OS/credential paths (`~/.ssh`, `~/.aws`, `~/.gnupg`, `~/.kube`, `AppData`, `C:\Windows`, `/etc`, etc.)
  - Privilege elevation (`sudo`, `su`, `runas`, `Start-Process -Verb RunAs`)
  - Encoded/obfuscated shell invocations (`powershell -EncodedCommand`, `eval $(...)`, `curl ... | sh`)
  - Environment/token dumps (`printenv`, `env`, `Get-ChildItem Env:`, printing `ANTHROPIC_AUTH_TOKEN`)
- High/critical risk commands (`rm -rf`, `git push`, `git reset --hard`, package installs, registry edits) always require explicit developer confirmation in the approval dialog.

---

## 5. Optional Thailand Outbound Egress (Only After Written Compliance Approval)

If your organization has written compliance approval and operates a corporate LiteLLM gateway in a Thailand cloud VPC (e.g., AWS `ap-southeast-7` Bangkok, GCP Bangkok, or Azure Southeast Asia) or uses a private authenticated HTTPS egress gateway:

1. **Keep the FastAPI LLM Proxy and LiteLLM Gateway cleanly separated:**
   - Developer desktop apps always connect to **Laconic FastAPI** (`/api/v1/llm`).
   - Only **LiteLLM** makes outbound connections to `api.anthropic.com` (or AWS Bedrock / Google Vertex AI).
2. **Configure outbound egress at the LiteLLM runtime only** (never on developer laptops):
   - Option A: Deploy LiteLLM inside a Thailand cloud VPC behind a dedicated Cloud NAT / static egress IP.
   - Option B: Set `HTTPS_PROXY` / `NO_PROXY` on the LiteLLM service to point to an organization-owned private authenticated HTTP CONNECT proxy over WireGuard/IPsec/private VPC peering.
3. **Verify outbound egress IP from the LiteLLM runtime host (never from a browser):**

```bash
# Run inside the LiteLLM server / container environment only
curl -sS https://ifconfig.me && echo
```

Confirm the printed IP matches your company-owned static NAT / egress gateway IP and that `api.anthropic.com` is reachable over TLS without certificate errors.

---

## 6. Relevant Backend Environment Variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `DEVICE_TOKEN_TTL_HOURS` | `12` | Lifetime of opaque per-session device tokens |
| `LLM_PROXY_MAX_BODY_BYTES` | `10485760` (10 MB) | Max request payload size accepted by `/api/v1/llm/v1/*` |
| `LLM_PROXY_TIMEOUT_SECONDS` | `600.0` | Upstream read timeout for long-running streaming completions |
| `LLM_PROXY_RATE_LIMIT_PER_MINUTE` | `120` | Per-user sliding-window request limit on the LLM proxy |
| `LLM_PROXY_MAX_CONCURRENT_PER_USER` | `6` | Max concurrent in-flight streaming requests per user |
| `LOCAL_EVENT_STORE_COMMAND_OUTPUT` | `false` | Whether to persist raw local shell stdout/stderr in `SessionEvent` |
| `LOCAL_EVENT_MAX_BATCH_SIZE` | `100` | Max events accepted per `POST /api/v1/sessions/{id}/events` call |
| `LOCAL_EVENT_MAX_PAYLOAD_BYTES` | `262144` (256 KB) | Max JSON byte size per event batch |
