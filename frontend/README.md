# Laconic AI Workspace — Frontend

React 19 + TypeScript (strict) + Vite single-page application for **Laconic AI Workspace**.
Builds to static assets (`dist/`) served by Apache in production (no Node server required).

> **Package manager:** Always use **Yarn** (`yarn`, `yarn add`, `yarn dev`, `yarn build`, etc.).

## Prerequisites

* Node.js 22+ and Yarn 4 (`corepack enable`)
* Running Laconic backend on `http://127.0.0.1:8000` (`.\scripts\start.ps1` from repository root)
* Seeded development users (`admin`, `alice`, `audrey`):
  ```powershell
  cd backend
  .venv\Scripts\python -m app.cli create-user --username admin --email admin@example.com --role SUPER_ADMIN
  .venv\Scripts\python -m app.cli create-user --username alice --email alice@example.com --role DEVELOPER
  .venv\Scripts\python -m app.cli create-user --username audrey --email audrey@example.com --role AUDITOR
  ```

## Setup & Commands (PowerShell)

```powershell
cd frontend
yarn install --immutable
```

| Script | Purpose |
|---|---|
| `yarn dev` | Start Vite dev server on `http://localhost:3000` with `/api/v1` HTTP + WebSocket proxy to `http://127.0.0.1:8000` |
| `yarn build` | Type-check and build static production bundle into `frontend/dist/` |
| `yarn preview` | Preview the production build locally on port 3000 |
| `yarn lint` | Run ESLint (`typescript-eslint`, `react-hooks`, `jsx-a11y`) |
| `yarn typecheck` | Run TypeScript strict type-checking (`tsc -b --noEmit`) |
| `yarn test` | Run Vitest unit & component tests (Testing Library + MSW) |
| `yarn test:e2e` | Run Playwright end-to-end tests against the running backend |
| `yarn gen:api` | Regenerate `src/api/schema.d.ts` from `../docs/openapi.json` |
| `yarn format` | Format source files with Prettier |

## Environment Variables

| Variable | Default | Description |
|---|---|---|
| `VITE_AUTH_MODE` | `dev` | `dev` enables username dev-token login (stored in memory + `sessionStorage`, never `localStorage`). `trusted_header` disables the login form and relies on Apache SSO forwarding `X-Remote-User`. |
| `VITE_INSTALLATION_GUIDE_URL` | empty | Account menu link to the installation guide. Empty hides the item. |
| `VITE_PRICING_URL` | empty | Account menu link to the pricing page. Empty hides the item. |

Never store secrets, API keys, or provider URLs in frontend environment variables or code. The browser talks only to same-origin `/api/v1/...`.

## Mock Replay Mode (`?mock=1`)

When developing or demonstrating the Chat & Approvals UI without a configured `ANTHROPIC_API_KEY`, open any project page with `?mock=1` appended to the URL:

```text
http://localhost:3000/projects/<project-id>?mock=1
```

A mock replay bar appears in the Chat panel allowing you to replay all 8 recorded fixtures from `src/test/fixtures/agentSessions/` (streaming deltas, Write + approval, denied Bash, high-risk destructive approval, gateway error, budget alert, nested Task sub-agent, and reconnect backfill).

## Project Structure

```text
frontend/
  docs/apache.md                Apache static hosting + reverse proxy + WebSocket config
  e2e/                          Playwright end-to-end tests
  src/
    api/
      schema.d.ts               Generated from ../docs/openapi.json via yarn gen:api
      types.ts                  Re-exported OpenAPI schemas + typed free-form endpoints
      client.ts                 Fetch wrapper (Bearer header, 30s timeout, ApiError mapping)
      queryKeys.ts              Centralized TanStack Query keys
      endpoints/                Typed REST endpoint wrappers
    auth/                       AuthProvider, tokenStorage, LoginPage, route guards
    realtime/                   Framework-free AgentSocket, TerminalSocket, FakeAgentWebSocket
    stores/                     Zustand stores (sessionEvents, ui)
    components/
      ui/                       Accessible Radix/Tailwind primitives
      shared/                   AppShell, DataTable, ConfirmDialog, CodeBlock, StatusBadge, etc.
    features/
      dashboard/                Workspace status, storage bar, backups, recent items
      projects/                 Projects CRUD + session window (chat with tabbed side panel)
      files/                    Lazy file tree, context menu, upload/download, search
      editor/                   Lazy local Monaco editor, diff editor, ETag conflict dialog
      chat/                     Agent transcript, Markdown (sanitized), ToolCard, Composer
      approvals/                Keyboard-operable risk-coded ApprovalDialog with countdown
      terminal/                 xterm.js command runner bound to terminal WebSocket
      git/                      Git status, unified diff, branches, commit, push, GitHub PRs
      usage/                    Personal usage budget bar, Recharts chart, history table
      admin/                    Dashboard, Users & Depts, Workspaces, Org Usage, Audit Log
    test/
      setup.ts                  Vitest + MSW setup
      fixtures/agentSessions/   Recorded agent session JSON fixtures
```
