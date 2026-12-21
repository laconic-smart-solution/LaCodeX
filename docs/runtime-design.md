# Runtime design

How Claude Code runs for a developer, what isolates one developer from another, and what is
missing before production.

## Workspace layout

Each developer gets exactly one personal workspace (`workspaces.owner_id` is unique), created
together with the user. On disk (`WORKSPACES_ROOT`, default `var/workspaces`):

```
dev-<username>/
  projects/<project-slug>/   project files: the agent's and terminal's working directory
  sessions/                  per-session scratch data
  config/                    workspace configuration
  .claude/                   CLAUDE_CONFIG_DIR: Claude Code state, transcripts (resume), never ~/.claude
  home/                      HOME / USERPROFILE / APPDATA / LOCALAPPDATA for agent and terminal processes
  tmp/                       TEMP / TMP
  .trash/                    deleted files and projects (recoverable by an administrator)
```

Workspace storage quota (`storage_quota_mb`) is enforced on writes through the Files API (edits and
uploads). It is **not** enforced on files the agent or terminal commands create; usage is measured
(`GET /workspaces/me/status`) but not capped for those paths.
CPU and memory limits are stored per workspace and applied to terminal commands (below).

## Runtime provider abstraction

`RuntimeProvider` (`app/runtime/provider.py`) is the only code that starts processes or knows
where workspaces live:

| Method | Purpose |
|---|---|
| `layout(slug)` / `provision(slug)` | Directory layout, created on demand |
| `start(slug)` / `stop(slug)` | Workspace lifecycle (local: directory checks) |
| `storage_used_bytes(slug)` | Quota accounting |
| `agent_launch_spec(layout, project_dir, model_env)` | cwd, CLI path and environment for Claude Code |
| `spawn_command(spec)` | Start a terminal command with resource limits |
| `ensure_execution_allowed()` | Refuse execution when isolation is insufficient |
| `isolation_level` | `none`, `process` or `isolated` |

Implemented: `LocalRuntimeProvider` (`RUNTIME_PROVIDER=local`), isolation level `process`.
Required for production but **not implemented**: an `isolated` provider (see
`agent-runtime/execution/README.md`).

## Claude Code process

* Started by the Claude Agent SDK (`ClaudeSDKClient`), one CLI process per active session,
  using the Windows-native `claude.exe` bundled with `claude-agent-sdk` (or `CLAUDE_CLI_PATH`).
* `cwd` = the project directory. `setting_sources=[]`: no user, project or local
  `settings.json` is loaded, so a repository cannot weaken permissions with its own settings.
* Environment: the SDK merges the API process environment into the CLI environment, so
  `agent_launch_spec` sets every variable that is not on a short allowlist to an empty string
  (this blanks database/Redis passwords, the master key and any `ANTHROPIC_*` in the server
  environment). It then sets `HOME`, `APPDATA`, `TEMP`, `CLAUDE_CONFIG_DIR` to workspace
  directories and adds the model environment from the gateway:
  `ANTHROPIC_BASE_URL=<LiteLLM>` and `ANTHROPIC_AUTH_TOKEN=<the user's virtual key>`.
  Telemetry and auto-update traffic are disabled.
* System prompt: a custom general-assistant prompt built from
  `agent-runtime/claude/system-prompt.md`, the project's `instructions` and its `CLAUDE.md`.
  The Claude Code coding preset is not used.
* Web tools are in `disallowed_tools` unless `CLAUDE_ALLOW_WEB_TOOLS=true`.
* Limits: `CLAUDE_MAX_TURNS` per prompt, `CLAUDE_MAX_SESSIONS_PER_USER` active sessions,
  `CLAUDE_MAX_CONCURRENT_RUNNERS` per API process, idle shutdown after
  `CLAUDE_IDLE_TIMEOUT_SECONDS`.

## Permissions

Two layers, both always active (Claude Code's permission system is never disabled):

1. **`PreToolUse` hook** (`on_failure="block"`, so a hook error blocks the tool). It runs
   `ToolPolicy.evaluate` and returns `deny` for policy violations, otherwise `ask`. Returning
   `ask` forces every remaining decision through step 2, even if a tool would otherwise be
   auto-approved by the CLI.
2. **`can_use_tool` callback** evaluates again and then either allows (read-only tools, safe
   commands, edits in `acceptEdits` mode) or creates an `approval_requests` row, emits
   `permission_request`, sets the session to `WAITING_FOR_APPROVAL` and waits for the developer's
   decision (or `CLAUDE_APPROVAL_TIMEOUT_SECONDS`, then `EXPIRED` = deny).

`ToolPolicy` rules:

| Tool | Decision |
|---|---|
| Any path argument outside the project directory (absolute elsewhere, `..`, UNC, drive change, symlink/junction escape) | deny |
| Read, Glob, Grep, LS, TodoWrite and similar read-only tools | allow |
| Write, Edit, MultiEdit, NotebookEdit | ask (`default`), allow (`acceptEdits`), deny (`plan`) |
| Bash / PowerShell | classified by `agent-runtime/policies/command-policy.json`: deny-list → deny; destructive → ask (high risk), always, in every mode; safe → allow; anything else → ask |
| WebFetch / WebSearch | deny unless web tools are enabled, then ask |
| MCP tools and unknown tools | ask |

`bypassPermissions` cannot be selected through the API; allowed modes are `default`,
`acceptEdits` and `plan`.

## Terminal

The terminal WebSocket is **a command runner, not a shell**:

* The command line is split with `shlex`; the first word must be in `terminal_executables` of
  the policy file (git, python, pip, node, npm, pytest, ...). No shell is used, so pipes,
  redirection and `&&` are not interpreted. For `.cmd`/`.bat` targets, shell metacharacters are
  rejected because Windows would pass them to `cmd.exe`.
* The same classification as the agent applies: denied commands are refused. Destructive commands
  (for example `git push`, `rm`) are allowed because the developer typed them; every command is
  audited with its risk level (command text redacted, truncated to 500 characters).
* Path arguments must stay inside the project.
* Each command runs in its own **Windows Job Object**: memory limit, CPU rate limit and
  process-count limit from the workspace. The process is created suspended and resumed only after
  it is inside the job, so neither it nor its children run unlimited; if the job cannot be applied the
  command is killed and refused (`RUNTIME_LIMITS_FAILED`); the whole process tree is killed on timeout, `kill`
  or disconnect. Output is capped at `TERMINAL_MAX_OUTPUT_BYTES`.
* Commands run in a child process, never inside the API process.

## Session lifecycle and recovery

```
CREATED → INITIALIZING → RUNNING ⇄ WAITING_FOR_APPROVAL
                       │
                       ├→ COMPLETED (turn finished; runner idles, accepts follow-ups)
                       ├→ FAILED    (error, runtime lost; resumable if a transcript exists)
                       └→ STOPPED   (stopped by the developer)
COMPLETED / FAILED / STOPPED → (resume) → COMPLETED or CREATED → next prompt continues the conversation
```

The CLI's `session_id` is stored as `coding_sessions.sdk_session_id`. A new runner passes
`resume=<sdk_session_id>` when the transcript exists in the workspace's `.claude/projects/`
directory, so the conversation continues after a stop, an idle shutdown, an API restart or
a crash.

## Windows limitations (current, `process` isolation)

* Agent tools (Bash/PowerShell, file edits) execute **as the API service account**. The Agent
  SDK's OS sandbox is only available on macOS/Linux. Path checks and command policy reduce the
  risk but are **not a security boundary**: a sufficiently creative command could escape the
  project directory or reach the network.
* Job Object limits apply to terminal commands, not to the Claude Code CLI process tree.
* The agent's process can read its own environment, including the user's LiteLLM virtual key
  (that key is per-user, budget- and rate-limited, and revocable; the provider key is never
  present). The command policy denies the obvious ways to print it.

For this reason `RUNTIME_REQUIRE_ISOLATION=true` is mandatory in production, and with it the
local provider refuses to run agent tools and terminal commands. Production needs an
`isolated` provider that runs each workspace under its own OS identity or VM.
