# Frontend build plan and Antigravity prompt

Part 1 is the plan, for people. Part 2 is the prompt: paste everything from
"BEGIN PROMPT" to "END PROMPT" into Antigravity, with this repository open as the workspace.

---

## Part 1: Plan

### Goal

Build a web UI for the existing backend: developers log in, manage projects and files, chat with
the Claude Code agent (streaming, tool cards, approvals), run terminal commands, use git, and see
their usage. Administrators and auditors get user, workspace, usage and audit screens. The
backend is finished and is not changed by this work.

### Technology choices

| Concern | Choice | Why |
|---|---|---|
| Framework | React 19 + TypeScript (strict) + Vite | Static build that the existing Apache can serve; no Node server in production |
| Routing | React Router (data routers) | Nested layouts: workspace → project → session |
| Server state | TanStack Query | Caching, invalidation after mutations, retries |
| Client state | Zustand (session event store, UI state) | Small; works outside React for the WebSocket client |
| API types | `openapi-typescript` generated from `docs/openapi.json` + a thin `fetch` client | One source of truth; no hand-written DTOs |
| UI kit | Tailwind CSS + shadcn/ui (Radix) + lucide icons | Accessible components, consistent look |
| Editor | Monaco (`@monaco-editor/react`) | Code editing with syntax highlighting and a diff view |
| Terminal | xterm.js | Renders command output |
| Markdown | `react-markdown` + `remark-gfm` + `rehype-sanitize`, Shiki for code | Safe rendering of agent output |
| Charts | Recharts | Usage graphs |
| Tests | Vitest + Testing Library + MSW; Playwright for end-to-end | MSW plays recorded event streams without a model |
| Lint/format | ESLint (typescript-eslint, react-hooks, jsx-a11y) + Prettier | |

### Phases and deliverables

| Phase | Deliverable | Done when |
|---|---|---|
| 0. Scaffold | `frontend/` with Vite, TS strict, Tailwind, shadcn, ESLint, Vitest, Playwright, MSW, generated API types, dev proxy | `npm run dev`, `lint`, `typecheck`, `test` all pass |
| 1. Foundation | API client (error envelope, auth header, request id), auth (dev token login / trusted-header mode), app shell, permission-aware navigation, error and empty states | Log in as a seeded user; `/users/me` drives the menu |
| 2. Workspace and projects | Dashboard (workspace status, storage, active sessions, usage summary), project list/create/edit/delete | CRUD works against the real backend |
| 3. Files and editor | File tree, Monaco tabs, save with ETag conflict handling, create/rename/delete/upload/download, search | Conflicting save shows a resolution dialog |
| 4. Agent chat | Session list/create, WebSocket client with replay/reconnect, event store, streaming text, tool cards, approvals, interrupt/stop/resume, permission mode switch, usage per turn | Recorded event fixtures render correctly in tests; live session works with the backend |
| 5. Terminal | xterm panel bound to the terminal WebSocket | Runs `python --version`, shows blocked-command errors, kill works |
| 6. Git and GitHub | Status, diff (Monaco diff), branches, commit, push, link repository, open pull request | Works on a local repository; GitHub parts show "not configured" gracefully |
| 7. Usage | Personal usage page with budget bar, daily chart, history table | |
| 8. Admin | Dashboard, users (create, edit roles, activate), departments, workspaces (limits, backup/restore), org usage, audit log | Visible only with the matching permission |
| 9. Hardening | Accessibility pass, responsive layout, Playwright flows, production build + Apache config + deployment notes | Build served by Apache works with same-origin API |

### Risks and how the plan handles them

* **No model key yet**: agent turns fail without `ANTHROPIC_API_KEY`. The chat UI is developed
  and tested against recorded event fixtures (MSW + a fake WebSocket), then checked live when a key exists.
* **Security**: no tokens in `localStorage` in production mode, agent output sanitized, no secrets in the bundle.
* **Contract drift**: types are generated from `docs/openapi.json`; WebSocket frames are typed by hand from
  `docs/frontend-integration-guide.md` and covered by tests.

---

## Part 2: Prompt for Antigravity

BEGIN PROMPT

You are building the web frontend for **Laconic AI Workspace**, an internal AI coding platform.
The backend in this repository is complete and running; your job is the frontend only. Work in
the new folder `frontend/` at the repository root. Work in phases (below), keep the app runnable
after each phase, and verify each phase yourself in the browser before moving on.

### 0. Read first (sources of truth)

Read these files completely before writing code. If anything in this prompt disagrees with them,
the files win.

1. `docs/frontend-integration-guide.md`: auth, WebSocket protocols, event types, approval flow, terminal frames.
2. `docs/api-documentation.md`: every endpoint, permissions, the error envelope and error codes.
3. `docs/openapi.json`: request and response schemas (generate TypeScript types from it).
4. `docs/security.md`: roles and permissions, what must never reach the browser.
5. `docs/runtime-design.md`: session states, permission modes, terminal limitations.

### Hard rules

* **Do not modify anything outside `frontend/`**, except adding `frontend/node_modules/`,
  `frontend/dist/`, `frontend/playwright-report/` and `frontend/test-results/` to the root `.gitignore`.
  If the backend seems to need a change, write it down in `frontend/BACKEND_GAPS.md` and work around it.
* Do not read, print or copy `.env`. Never put secrets, API keys or provider URLs in frontend code.
  The browser only ever talks to `/api/v1/...` on its own origin.
* No Docker, WSL, Nginx or Node server in production. Production output is static files in
  `frontend/dist/`, served by the existing Apache, which proxies `/api/v1/` to the backend.
* Target is native Windows. All scripts must work in PowerShell (`npm run …`). No bash-only scripts.
* Do not claim something works unless you ran it. At the end, report exactly which checks you ran and their results.
* Do not invent endpoints, fields or event types. Use only what the docs and `openapi.json` define.
  For responses typed as a free-form object in `openapi.json` (file tree, git status, admin dashboard),
  use the shapes given in this prompt and confirm them against the running backend.

### Environment

* Backend: `http://127.0.0.1:8000`, API prefix `/api/v1`, Swagger UI at `/api/v1/docs`. Start it with
  `.\scripts\start.ps1` (add `-WithLiteLLM` for the model gateway; that takes 1–3 minutes). Stop with `.\scripts\stop.ps1`.
* The backend runs in `AUTH_MODE=dev`. Create users from PowerShell:
  ```powershell
  cd backend
  .venv\Scripts\python -m app.cli create-user --username admin --email admin@example.com --role SUPER_ADMIN
  .venv\Scripts\python -m app.cli create-user --username alice --email alice@example.com --role DEVELOPER
  .venv\Scripts\python -m app.cli create-user --username audrey --email audrey@example.com --role AUDITOR
  ```
* Backend CORS allows `http://localhost:3000`, so run the Vite dev server on **port 3000** and
  also proxy `/api/v1` (HTTP and WebSocket, `ws: true`) to `http://127.0.0.1:8000`. Use relative URLs
  (`/api/v1/...`) everywhere, so the same build works behind Apache.
* No Anthropic key may be configured. Agent turns then end in an `error` event. Build and test the
  chat against recorded fixtures (section 6) and handle that error state gracefully.

### Stack (use exactly this unless a library is unavailable; then pick the closest and note it)

React 19, TypeScript `strict`, Vite, React Router, TanStack Query, Zustand, Tailwind CSS, shadcn/ui
(Radix) + lucide-react, `@monaco-editor/react`, `@xterm/xterm` (+ fit addon), `react-markdown` +
`remark-gfm` + `rehype-sanitize`, Shiki (or Monaco colorizer) for code blocks, Recharts, `date-fns`,
Zod for form validation (react-hook-form), Vitest + Testing Library + MSW, Playwright, ESLint
(typescript-eslint, react-hooks, jsx-a11y) + Prettier.

npm scripts required: `dev`, `build`, `preview`, `lint`, `typecheck`, `test`, `test:e2e`, `gen:api`
(`openapi-typescript ../docs/openapi.json -o src/api/schema.d.ts`).

### Architecture

```
frontend/src/
  api/          schema.d.ts (generated), client.ts (fetch wrapper), endpoints/*.ts, queryKeys.ts
  auth/         AuthProvider, token storage, login page, permission helpers (can("coding:use"))
  realtime/     agentSocket.ts, terminalSocket.ts (framework-free classes), types.ts (frame/event unions)
  stores/       sessionEvents.ts (Zustand: per-session ordered events + streaming buffer), ui.ts
  features/     dashboard/ projects/ files/ editor/ chat/ approvals/ terminal/ git/ usage/ admin/
  components/   shared UI (DataTable, ConfirmDialog, EmptyState, ErrorState, StatusBadge, CodeBlock …)
  routes.tsx, main.tsx, App.tsx
```

**API client** (`api/client.ts`):
* `fetch` wrapper that adds `Authorization: Bearer <token>` in dev mode, JSON encoding, and a 30 s timeout.
* Every non-2xx response has the body `{"error":{"code","message","details","request_id"}}`. Throw an
  `ApiError` with `status`, `code`, `message`, `details`, `requestId`. Map codes to UI behaviour:
  `UNAUTHENTICATED` → go to login; `NOT_FOUND` → not-found view; `VALIDATION_FAILED` → field errors
  from `details`; `ETAG_MISMATCH` → conflict dialog; `BUDGET_EXCEEDED` / `QUOTA_EXCEEDED` /
  `RATE_LIMITED` / `RUNTIME_BUSY` → explanatory toast; 503 codes → "service unavailable" banner.
  Show `request_id` in error details for support.
* List endpoints return `{items, total}`; build a reusable paginated table on top.

**Auth**:
* Two modes from `VITE_AUTH_MODE`: `dev` (default) and `trusted_header`.
* `dev`: login page with a username field → `POST /api/v1/auth/dev-token {"username"}` → keep the
  token in memory plus `sessionStorage` (never `localStorage`); respect `expires_at`; logout calls
  `POST /api/v1/auth/logout` and clears it. WebSocket URLs append `?access_token=<token>`.
* `trusted_header`: no login page and no token; Apache handles identity. A 401 shows "Not signed in"
  with a reload button.
* After auth, `GET /api/v1/users/me` returns the profile, `roles` and `permissions`. Gate routes and menu
  items on permissions (not role names): `coding:use`, `users:read`, `users:write`, `roles:assign`,
  `workspaces:read_all`, `workspaces:manage`, `usage:read_all`, `admin:dashboard`, `audit:read`.
  The backend enforces these too; the UI only hides what the user can't use.

### Screens and behaviour

**App shell**: left sidebar (Workspace, Projects, Usage; Admin section by permission), top bar with
user menu (profile, logout), global toasts, a connection indicator for live sockets, light/dark theme.

**Dashboard** (`/`): `GET /workspaces/me/status` (status, storage used vs quota as a progress bar,
active sessions, `isolation_level`), recent projects, recent sessions, `GET /usage/me` summary with
budget bar. Workspace start/stop buttons (`POST /workspaces/me/start|stop`; stop returns 409 while
sessions are active, so explain that). Backups list and "Back up now" (`/workspaces/me/backups`).

**Projects** (`/projects`, `/projects/:projectId`): list, create (name, description, instructions),
edit, delete with typed-name confirmation (files go to trash). Project page layout is a 3-pane IDE:
file tree (left), editor and diff tabs (centre), and a right panel with tabs **Chat | Git**. The
terminal is a bottom panel that can be toggled.

**Files and editor**:
* `GET /files/tree?project_id&path&depth=3` returns `{"root": Node, "truncated": bool, "entries": n}`, where
  `Node = {path, name, type: "file"|"directory", size, modified_at, etag?, mime_type?, children?}`.
  Load deeper levels lazily (call again with `path` set to the folder) and show a notice when `truncated`.
* Open files: `GET /files/content` → `{path, content, etag, …}`; keep `etag` per tab. Binary files
  (`BINARY_FILE`) offer a download (`/files/download`) instead.
* Save: `PUT /files/content {project_id, path, content, if_match: etag}`. On `ETAG_MISMATCH`, show a dialog:
  reload theirs, overwrite (save without `if_match`), or view a Monaco diff of mine vs theirs.
  Track dirty tabs; warn before closing a dirty tab or leaving the page. Ctrl+S saves.
* Context menu: new file/folder (`POST /files`), rename (`POST /files/rename`), delete
  (`DELETE /files?…&recursive=true` for folders, with confirmation), upload (multipart `POST /files/upload`
  with `project_id`, `directory`, `overwrite`, `file`; show size errors), download.
* Search panel: `GET /files/search?project_id&q&regex&glob`; clicking a result opens the file at the line.
* When the agent emits `file_changed`, refresh that path in the tree. If the file is open and not dirty,
  reload it; if it is dirty, show a "changed by agent" banner with reload and diff options.

**Chat (agent)**: this is the core feature; build it carefully.
* Sessions list for the project (`GET /sessions?project_id`), "New session" (`POST /sessions` with
  `project_id`, optional `title`, `model`, `permission_mode`). Allowed models come from the
  `system` init event `tools`/`model` and the backend config; if unknown, offer
  `claude-sonnet-5-5` (default), `claude-opus-5-5`, `claude-haiku-5-5` and handle `VALIDATION_FAILED`.
* `realtime/agentSocket.ts`: a framework-free class that connects to
  `/api/v1/agent/{sessionId}?access_token=…&after_sequence=<lastSeq>`, handles `ws.connected`, replay,
  `ws.replay_complete`, live events, `ws.ack`, `ws.error`, `ws.pong`; sends `ping` every 25 s;
  reconnects with exponential backoff (0.5 s → 10 s, with jitter) resuming from the last persisted
  `sequence`; stops reconnecting on close codes 4401 (go to login), 4403 and 4404 (show message).
* Event store: per session keep events ordered by `sequence`, ignore duplicates (`sequence <= last`),
  and keep `text_delta` (`sequence: null`) only in a transient streaming buffer that is replaced when
  the `assistant_message` arrives. After reconnect, drop the partial buffer.
* Rendering, one component per event type (see the event table in the integration guide):
  user bubble (`user_message`); assistant markdown (`assistant_message`, sanitized; code blocks with copy
  buttons); collapsible `thinking`; **tool cards** that merge `tool_call` + `tool_status` + `tool_result` by
  `tool_use_id` (Bash/PowerShell shows the command and output; Write/Edit shows the file path with an "open"
  link and, for Edit, the old/new strings as a diff; Read/Grep/Glob are compact; unknown tools show JSON);
  nest cards with `parent_tool_use_id` under the parent `Task` card; status chips from `session_status`;
  `usage` as a small token/cost line ("estimated"); `session_completed` as a turn divider with duration;
  `error` and `BUDGET_ALERT` as banners. Auto-scroll that stops when the user scrolls up, with a "jump to latest" button.
* Composer: multiline input (Enter sends, Shift+Enter newline), max 100,000 characters; send via the socket
  frame `user_message` (fall back to `POST /sessions/{id}/messages` if the socket is down). Disable while
  `WAITING_FOR_APPROVAL` (backend returns `APPROVAL_PENDING`). Show "queued" when a turn is running.
  Buttons: Interrupt (while RUNNING), Stop, Resume (when STOPPED/FAILED and `resumable` is true).
  A permission mode selector (`default` / `acceptEdits` / `plan`, via `PATCH /sessions/{id}`) with a short
  explanation of each. Never offer a "bypass permissions" option.
* **Approvals**: on `permission_request`, show a prominent dialog/card with `tool_name`, the command or file
  path from `tool_input`, `risk_level` (low/medium/high/critical, colour-coded; high and critical need an
  extra confirmation click), `reason` and a countdown to `expires_at`. Approve/Deny (optional message) via
  the `approval_decision` frame or `POST /sessions/{id}/approvals/{approval_id}`. Close it on
  `permission_resolved`. On page load also fetch `GET /sessions/{id}/approvals?status=PENDING`.
  Show a badge on the session in the list while an approval is pending.

**Terminal** (bottom panel): `realtime/terminalSocket.ts` connects to `/api/v1/terminal/{sessionId}`.
It is **one command at a time, not a shell**: show the `ready` frame's `allowed_programs` as hints and
explain that pipes, `&&` and redirection are not supported. Input line → `{"type":"exec","command",
"timeout"}`; render `output` into xterm; `started`/`exit` lines with exit code and duration; `kill`
button; when a command is running, typed lines go to `{"type":"input","data": line + "\n"}`; Ctrl+D
sends `eof`; show `error` frames (`COMMAND_BLOCKED`, `COMMAND_NOT_ALLOWED`, `BUSY`, …) in red.
Keep command history (up/down arrows).

**Git panel**: `GET /projects/{id}/git/status` → `{branch, tracking, files:[{status, path}], clean}`;
show changed files and click to see the diff (`/git/diff` → `{diff, truncated}`, render as a unified diff,
or Monaco diff where both versions are available). Branches (`GET /git/branches`, which lists local and remote,
`current` flag; create via `POST {name, start_point?, checkout}`), commit (`POST /git/commit {message, paths?}`),
push (`POST /git/push {branch}`, with a confirmation since it is outward-facing), "Initialise repository"
when `NOT_A_REPOSITORY`. GitHub: link repository (`POST /projects/{id}/repository {connection_id, full_name,
clone}` with connections from `GET /github/connections` and repositories from
`GET /github/connections/{id}/repositories`), open pull request (`POST /projects/{id}/pull-requests {head,
base?, title, body?, draft}`). If the backend returns `GITHUB_NOT_CONFIGURED`, show a friendly
"GitHub integration is not configured" state instead of errors.

**Usage** (`/usage`): `GET /usage/me` (today, month to date, budget with `used_ratio` and `exceeded`, daily
series, `cost_note`); chart of daily tokens and estimated cost; history table from `GET /usage/history`
(filters `since`, `until`, `session_id`). Always label money as **estimated**.

**Admin** (each page gated by its permission):
* Dashboard (`admin:dashboard`): `GET /admin/dashboard`, which has `users` (`total`, `active`), `workspaces`,
  `sessions` (`active_sessions`), `runtime` (`provider`, `isolation_level`, `isolation_required`,
  `running_instances`, `workers[]`), `usage` (`today`, `month_to_date`). Show a clear warning when
  `isolation_level` is not `isolated`.
* Users (`users:read`; editing needs `users:write`): table with search/department/active filters; create
  user form (employee_id, username, email, display_name, department_code, roles, monthly_budget_usd);
  edit roles, activate or deactivate, budget. Departments list/create.
* Workspaces (`workspaces:read_all`; editing needs `workspaces:manage`): list; edit limits
  (`storage_quota_mb`, `cpu_limit`, `memory_limit_mb`); backup; restore from a backup file name (strong
  confirmation: it overwrites files).
* Usage (`usage:read_all`): by user, by model, by day.
* Audit log (`audit:read`): filterable table (action, actor, resource type, since), details JSON viewer.

### Cross-cutting requirements

* Accessibility: keyboard navigation everywhere, focus management in dialogs, ARIA labels, colour contrast AA.
  Approval dialogs must be fully keyboard operable.
* Security: render agent and file content only through sanitized markdown or plain text (never
  `dangerouslySetInnerHTML` with unsanitized input); no `eval`; external links get `rel="noopener noreferrer"`;
  no analytics or third-party network calls; add a strict CSP in `index.html` (`default-src 'self'`,
  `connect-src 'self' ws: wss:`, allowances only as Monaco/xterm need them, documented).
* Performance: virtualise long chat transcripts and large tables; code-split routes; Monaco loaded lazily.
* Resilience: every query has loading, empty and error states; sockets show connection status; nothing
  breaks when the backend restarts (reconnect and replay).
* Times shown in the user's local time zone; sizes human-readable; IDs truncated with copy buttons.

### Tests and verification (all required)

1. **Unit/component (Vitest + Testing Library + MSW)**: API client error mapping; auth flow; event store
   (ordering, de-duplication, delta replacement, replay after reconnect); every chat event component;
   approval dialog (risk levels, countdown, approve/deny); ETag conflict dialog; terminal frame handling.
2. **Recorded fixtures**: create `src/test/fixtures/agentSessions/*.json`, each a realistic event sequence
   following the documented envelope: plain reply with deltas; tool use with Write + approval approved;
   Bash denied; destructive command with high-risk approval; gateway error; budget alert; sub-agent (`Task`)
   with nested tools; reconnect mid-turn (gap backfill). Implement a fake agent WebSocket for tests and for a
   `?mock=1` dev mode that replays a fixture with realistic timing, so the chat UI can be shown without a model.
3. **Playwright** (against the running backend in dev mode with the users created above): log in as alice;
   create a project; create, edit, save and rename a file; ETag conflict (edit the same file in two tabs);
   run `python --version` in the terminal and see a blocked command error; create a session and see it
   connect (with no model key, the turn shows the error state); log in as audrey and verify the
   admin/audit pages are visible but user editing is not; log in as alice and verify admin pages are hidden.
4. Run and report: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`, `npm run test:e2e`.

### Deliverables

* `frontend/` app as described, with `frontend/README.md`: setup (`npm ci`), dev, test, build, env vars
  (`VITE_AUTH_MODE`), mock mode, project structure.
* `frontend/docs/apache.md`: how to serve `dist/` with the existing Apache (DocumentRoot or Alias, SPA
  fallback to `index.html` for non-`/api/` paths, cache headers for hashed assets, and the `/api/v1`
  HTTP + WebSocket reverse proxy from `docs/deployment.md`).
* `frontend/BACKEND_GAPS.md`: anything the UI needed but the API lacks (or "none").
* A final report: what was built, which checks ran with their results, known limitations.

### Order of work

Phase 0 scaffold → 1 foundation (client, auth, shell) → 2 dashboard and projects → 3 files and editor →
4 chat, approvals and fixtures → 5 terminal → 6 git/GitHub → 7 usage → 8 admin → 9 accessibility, Playwright,
build, Apache docs. After each phase: run lint, typecheck and tests, open the app in the browser and check the
phase's screens against the running backend, then summarise what was verified.

END PROMPT
