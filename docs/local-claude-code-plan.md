# Claude Code on the developer's computer: build plan

Status: plan only, nothing here is built. This expands phases 2 and 3 of
[desktop-app-plan.md](desktop-app-plan.md) into concrete work, based on the code as it is now.

## 1. What the developer gets

In the desktop app, **New session → On this computer**, pick a folder, and chat as today. Claude Code
runs on their PC, so every Claude Code tool works there: reading and editing files, search, running
PowerShell or bash commands (Java, npm, git, tests), subagents, plan mode, todo lists, web fetch.
New Claude Code tools arrive with app updates, without us writing them.

What stays the same:

- Sign-in, projects, the chat screen, tool cards and approval dialog.
- The Claude API key stays on the server, used only inside LiteLLM. Budgets and rate limits still apply.
- Server sessions keep working exactly as now, including the PC folder bridge.

## 2. How it fits together

```
Desktop app
  Renderer (React app)  ── IPC ──  Main process
                                    ├─ approvals and hard rules (§5)
                                    └─ Agent host (utility process)
                                         └─ Claude Agent SDK → Claude Code
                                              │ model calls: HTTPS, short-lived device token
Server                                        ▼
  Apache ── FastAPI ── /api/v1/llm/*  (checks the token, adds the user's LiteLLM key)
                 │                         └─ LiteLLM ── user's own Claude key ── Anthropic
                 └─ /api/v1/sessions/{id}/events  (history, sidebar, audit)
```

1. The app calls `POST /sessions` with `location: "local"`, the project and the folder path.
2. The server returns the session and a **device token** (opaque, 12 hours, this session's user only).
3. The agent host starts Claude Code with `ANTHROPIC_BASE_URL=https://<server>/api/v1/llm` and the
   device token as `ANTHROPIC_AUTH_TOKEN`, working directory = the chosen folder.
4. Every tool call goes through the SDK's `canUseTool` callback to the main process (§5).
5. SDK messages are turned into the same event format server sessions use, shown at once in the
   chat, and uploaded to the server in batches for history.
6. Stop or Interrupt ends the agent; closing the app kills the process tree.

## 3. Model access through the backend (not a public LiteLLM)

The earlier plan published LiteLLM through Apache and gave each device a virtual key. Proxying
through FastAPI is safer and needs no Apache change:

- `POST /api/v1/llm/v1/messages` and `/v1/messages/count_tokens`: accept only a device token, look up
  the user, check they are active and allowed local sessions, then stream the request to LiteLLM with
  the user's existing virtual key. The virtual key and the Claude key never leave the server.
- Device tokens: random, stored **hashed** in PostgreSQL, 12-hour expiry, revoked on sign-out,
  user deactivation or device revoke. Refreshed by the app while a session is open.
- Only allowed models pass; request size is limited; the master key is never accepted here.
- LiteLLM spend, budget and rate limits work as today, because the same virtual key is used.

## 4. Running Claude Code inside the app

- **Package:** the Claude Agent SDK for TypeScript (`@anthropic-ai/claude-agent-sdk`), pinned like the
  Python one. First task in phase B: confirm how it brings Claude Code on each OS (bundled script or
  native binary) and that electron-builder packs it outside the asar so it can run.
- **Process:** Electron `utilityProcess`, one per running session, so a crash never freezes the window.
- **Isolation from the developer's own Claude setup:** a separate config folder inside the app's data
  (`CLAUDE_CONFIG_DIR`), no user or project settings loaded, so a folder's `.claude/settings.json`
  hooks cannot run code by themselves. The folder's `CLAUDE.md` is read as instructions.
  Auto-update and non-essential traffic off.
- **System prompt:** the same Laconic prompt as server sessions, with a local-computer section.
- **Windows:** Claude Code's bash tool needs Git for Windows; the app checks and tells the user if it
  is missing. PowerShell works without it.
- **MCP servers:** none at first; the developer's own MCP servers are a later option.

## 5. Permissions and safety

Allowed modes: **default** (ask) and **plan**, plus **acceptEdits** if the role allows it. Never
bypassPermissions.

| Tool call | Behaviour |
|---|---|
| Read, search, list inside the session folder | Allowed |
| Read outside the folder | Asks |
| Edit or create files inside the folder | Asks (or allowed in acceptEdits) |
| Edit outside the folder | Asks, every time |
| Any command | Asks, showing the full command and its folder |
| Delete recursively, format, registry/system settings, installs, `git push`, `curl … \| sh`, encoded PowerShell | Asks with a red warning, never "allow for session", even in acceptEdits |
| `sudo`, `runas`, `Start-Process -Verb RunAs` | Refused: the app never runs elevated |
| Protected folders (Windows, Program Files, AppData, `.ssh`, `.aws`, the app's own data) | Refused |

- Rules are enforced in the **main process**, reusing `desktop/src/pc/paths.ts` and the command
  classes of `backend/app/runtime/policy.py` ported to TypeScript. The page only shows the dialog.
- Approvals use the existing approval dialog. "Allow for this session" is offered only for safe kinds.
- Honest limit: once a command is approved it can do anything the Windows account can. The dialog is
  the protection, so it must show exactly what will run.
- The role setting **Local sessions** (off by default) controls who gets this.

## 6. History, sidebar and audit

- Session rows and events are stored on the server like server sessions, so the sidebar, history
  and usage pages work unchanged. File contents are not uploaded except what appears in tool
  output and messages.
- Uploaded events are validated, size-limited and passed through the existing redaction.
- Audit records: session start and end, each approval and denial, and each command run (command
  text and exit code, not the output).

## 7. Server changes

| Change | Notes |
|---|---|
| Migration: `coding_sessions.location` (`server`/`local`), `local_folder`, `device_id` | Existing rows become `server` |
| Migration: `devices`, `device_tokens` (hashed) | |
| `POST/GET/DELETE /devices` | Register, list, revoke; admin page lists all |
| `POST /sessions/{id}/device-token` | Issue and refresh |
| `/api/v1/llm/*` streaming proxy | §3 |
| `POST /sessions/{id}/events` | Batched upload, idempotent by event id |
| Runner skips local sessions | Server never starts Claude Code for them |
| Role permission `local_sessions` | Served with `/users/me` |

## 8. App changes

| Area | Work |
|---|---|
| `desktop/src/agent/` | Agent host, SDK wiring, event mapping, token refresh, process-tree kill |
| `desktop/src/agent/rules.ts` | Folder and command rules (§5) |
| Preload / IPC | `agent.start`, `send`, `interrupt`, `stop`, `answerApproval`, `onEvent` |
| Frontend | "On this computer" option in New session; laptop icon in sidebar; chat reads events from IPC for local sessions; local Files and Changes tabs from the chosen folder |
| Packaging | Ship the SDK and Claude Code per OS; installer grows (measure in phase B) |

## 9. Phases

| Phase | Result | Time |
|---|---|---|
| A. Server | Migrations, devices, device tokens, LLM proxy, event upload, role setting, tests | 1–1.5 weeks |
| B. Agent in the app | SDK packed on 3 OSes, a local session answers a message through the proxy | 1 week |
| C. Tools and approvals | Rules, approval dialog, plan mode, stop/interrupt, Git-for-Windows check | 1.5 weeks |
| D. UI | New-session option, sidebar, history, local Files/Changes tabs | 1 week |
| E. Hardening and release | Security review, smoke tests on 3 OSes, pilot with 2–3 developers | 1 week |

About 5–6 weeks. The first useful build (end of C) lets a developer run real commands on their PC.

## 10. Testing

- Backend: proxy auth (expired, revoked, other user's token, disallowed model), streaming, budgets,
  event upload limits and redaction.
- Desktop unit tests: every rule in §5, including tricky paths and disguised commands.
- Smoke test: local session against a fake Anthropic server (as `pc_cli.py` does today): file edit
  with approval, command with approval, denied command, refused elevation, stop mid-command.
- Manual: real model on Windows, macOS and Linux before the pilot.

## 11. Risks

| Risk | Mitigation |
|---|---|
| User approves a harmful command | Full command shown, warnings for dangerous kinds, no session-wide allow for them, no elevation |
| Device token stolen from the PC | Stored with `safeStorage`, 12-hour expiry, only reaches the proxy, budget-limited, revocable |
| Folder's own `.claude` hooks or settings run code | Not loaded |
| Claude Code update changes behaviour | Pinned version, smoke tests before each app release |
| Installer much larger | Measure in phase B; download per OS only |
| Unsigned installers warn on install | Signing certificates (desktop plan §16) |

## 12. Decisions needed

1. Which roles get local sessions? (Recommended: off by default, admin turns on per role.)
2. Should acceptEdits be allowed for local sessions, or always ask before edits?
3. Is it acceptable that command output and file text shown in the chat are stored on the server?
4. Require Git for Windows, or support PowerShell only?
