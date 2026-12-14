# Laconic AI Workspace Desktop: build plan

Status: phase 1 (the website in a desktop window) is built, see [desktop/README.md](../desktop/README.md). Server sessions can also use folders the developer shares from their computer (a bridge, not the local agent of §5). Local sessions, terminal, browser tabs and computer control are not built; the detailed plan for local sessions is [local-claude-code-plan.md](local-claude-code-plan.md). Target platforms: Windows 10/11, macOS 13+ (Apple silicon and Intel), Linux (Ubuntu 22.04+, Fedora 39+, Debian 12+).

## 1. Goal

A desktop app that has everything the website has, plus what a browser cannot do:

- Work on folders on the user's own computer, not only in the server workspace.
- Open a real terminal (PowerShell, cmd, bash or zsh) on the user's computer.
- Open web pages, including `localhost` dev servers, in browser tabs inside the app.
- Let Claude see the screen and use the mouse and keyboard ("computer control"), with the user's permission.

The website keeps working as it does now. The desktop app is a second way to use the same server, the same accounts and the same projects.

## 2. Two places a session can run

| | **Server session** (what the website does today) | **This-computer session** (new, desktop only) |
|---|---|---|
| Where Claude Code runs | On the server, in the user's workspace folder | On the user's computer, in folders they choose |
| Files | Server workspace | Local folders the user adds |
| Terminal | Server Command Runner (allow-listed commands) | Real local shell |
| Model calls | Server → LiteLLM | Desktop → server LiteLLM (HTTPS) with the user's virtual key |
| Claude key | User's own key, used only inside LiteLLM | Same: the key never leaves the server |
| Usage, budget, audit | Recorded on the server | Recorded on the server (LiteLLM spend plus events the app sends) |

A user picks the kind when they start a session. In the sidebar, this-computer sessions have a laptop icon.

## 3. Feature parity: everything from the website

Every page and feature the website has today must work in the desktop app on day one. The app loads the same React code, so most of this comes for free.

| Website feature | Desktop app | Work needed |
|---|---|---|
| Sign in with username and password | Same screen | Keep the token in the OS keychain so users stay signed in (see §8) |
| Sidebar: New session, Search, Workspace, Projects, Usage, Administration, sessions grouped by project, account menu, theme | Same | None |
| Workspace dashboard | Same | None |
| Projects list, create, edit, delete | Same | None |
| Session window: chat, composer, permission mode, Interrupt, Resume, Stop, cost, status | Same | None for server sessions; local sessions use a local transport (§5) |
| Tool approvals dialog | Same | Local sessions raise the same dialog through IPC |
| Right panel tabs: Files, Search, Changes, Terminal, open files | Same | Local sessions get local versions of each (§6) |
| Monaco editor, save with ETag conflict check, diff view | Same | Local files: conflict check by modified time and hash |
| Image preview, HTML and SVG preview | Same | Local files load through a safe custom protocol |
| Git: status, diff, branches, commit, GitHub link | Same | Local sessions run git on the user's machine |
| Server terminal (Command Runner) | Same | None |
| Usage page | Same | Includes this-computer sessions |
| Profile: change password, display name | Same | None. Claude keys are set by an admin, not in Profile |
| Admin: overview, users and departments, workspaces, org usage, audit log | Same | Adds desktop policy settings (§9) |
| Command palette (Ctrl/Cmd+K) | Same | Adds desktop commands (open folder, new terminal, new browser tab) |
| Light and dark theme | Same | Follows the OS theme by default |
| Mock replay mode (`?mock=1`) | Developer builds only | None |
| Toasts, service-unavailable banner, socket status | Same | Adds offline detection |

### Added in the desktop app

- Open local folders and add them to a session; recent folders list.
- Real terminal tabs: several at once, split, choose the shell, resize, copy and paste.
- Browser tabs: address bar, back and forward, reload, DevTools, open `localhost`.
- Computer control: screenshots, mouse, keyboard, app switching.
- Native menus, tray icon, system notifications (for example "Claude is waiting for approval"), keyboard shortcuts, several windows.
- Drag files from the desktop into chat or the file tree.
- Open a file in VS Code or the system's default app; "Show in Explorer/Finder".
- Deep links: `laconic://session/<id>` opens a session from a chat message or email.
- Auto-update.

## 4. Technology

| Part | Choice | Why |
|---|---|---|
| App shell | **Electron** (current stable) | Runs the existing React app unchanged; mature on all three OSes; built-in Chromium for browser tabs |
| UI | Existing `frontend/` (React 19, Vite, Tailwind) | One codebase for web and desktop |
| Local agent | **Claude Agent SDK (TypeScript)** in a separate utility process | Same agent as the server; ships the `claude` binary for each OS |
| Terminal | `node-pty` + xterm.js (already used) | Real ConPTY on Windows and pty on macOS and Linux |
| Browser tabs | Electron `WebContentsView` | Real Chromium, separate from the app's own pages |
| Computer control | `@nut-tree/nut-js` (mouse and keyboard) + Electron `desktopCapturer` (screenshots) | Works on Windows, macOS and Linux X11 |
| Secure storage | Electron `safeStorage` (DPAPI, Keychain, libsecret) | Tokens never sit in plain files |
| Packaging | `electron-builder` | NSIS/MSI, DMG/ZIP, AppImage/deb/rpm from one config |
| Updates | `electron-updater` from a server you host (or GitHub Releases) | Signed, staged updates |
| Tests | Vitest (unit), Playwright for Electron (end to end) | Playwright already covers the website |

Tauri would give a smaller download, but the terminal, the browser tabs and computer control would need far more native Rust code, and the browser engine differs on each OS. Electron is the lower-risk choice.

## 5. Architecture

```
┌──────────────────────────── Desktop app ────────────────────────────┐
│ Renderer (the React app, sandboxed, no Node access)                 │
│   │  window.laconic.*  (small, typed API through contextBridge)     │
│ Preload ── IPC allow-list ──┐                                       │
│ Main process                │                                       │
│   ├─ windows, menus, tray, updates, deep links                      │
│   ├─ permission broker (folders, commands, sites, apps)  ◀── every  │
│   │                                                  local action   │
│   ├─ Agent host (utility process) ── Claude Agent SDK ── claude     │
│   ├─ PTY host (utility process) ── node-pty ── shells               │
│   ├─ Browser tabs (WebContentsView, separate session/partition)     │
│   └─ Computer control (screenshots, input) ── only after approval   │
└───────────────┬─────────────────────────────────────────────────────┘
                │ HTTPS + WSS (Apache)
┌───────────────▼─────────── Server (existing) ───────────────────────┐
│ FastAPI: sign-in, projects, sessions, events, usage, audit, policy  │
│ LiteLLM: per-user virtual key → user's own Claude key               │
│ Server sessions: unchanged                                          │
└─────────────────────────────────────────────────────────────────────┘
```

Rules:

- The renderer never gets Node, file or shell access. It asks the main process through a short list of typed IPC calls. Each call is validated, and the permission broker checks it.
- The agent and the terminals run in separate processes, so a crash or a runaway command does not freeze the window.
- Server pages and local actions use one event format. The chat, tool cards and approval dialog do not need to know where the session runs.

### How a this-computer session runs

1. The user clicks **New session → On this computer**, picks a project and one or more folders.
2. The app calls `POST /sessions` with `location: "local"` and the folder names (not their contents).
3. The server returns the session id and a **short-lived LiteLLM virtual key** for this device (§8).
4. The agent host starts the Claude Agent SDK with `ANTHROPIC_BASE_URL` set to the server's public LiteLLM address and that virtual key.
5. Tool calls go through the permission broker (§7). Events stream to the UI locally and are copied to the server (`POST /sessions/{id}/events`) for history, the sidebar and audit. File contents are not uploaded unless the user chooses to sync.
6. Stop or interrupt kills the agent process tree.

## 6. Local versions of the panel tabs

| Tab | Server session | This-computer session |
|---|---|---|
| Files | Server file API | Local file tree limited to the chosen folders; watches for changes |
| Search | Server search | ripgrep bundled with the app |
| Changes | Server git | Local `git` (the app asks the user to install git if it is missing) |
| Terminal | Command Runner | Real shell in the session's folder |
| Browser | n/a | Browser tab |
| Screen | n/a | Live view of what Claude sees while controlling the computer |
| Open files | Server read/write with ETag | Local read/write with a modified-time and hash check |

## 7. Permissions and safety

The desktop app can do much more than the website, so it needs clear limits.

### Folders
- Claude can read and write only inside folders the user added to the session.
- Paths are resolved and checked after following symlinks and junctions.
- System folders cannot be added: `C:\Windows`, `Program Files`, `/System`, `/usr`, `/etc`, and the user's whole home folder. An admin can extend this list.
- Deleting files, and editing files outside the project such as `.env` or `.ssh`, always needs approval.

### Commands
- These permission modes work as on the server: default (ask), acceptEdits, plan.
- Some commands always need approval, whatever the mode: anything that deletes recursively, formats disks, changes system settings, installs software, uses `sudo` or runs as Administrator, or pushes to git.
- The app never runs elevated. If a command needs Administrator, Claude stops and asks the user to run it themselves.

### Browser
- Browser tabs use a separate browser profile: no access to the app's sign-in token or the user's normal browser passwords.
- Claude asks once per site before it acts on that site. Payment, banking and password forms are blocked from automation.
- Downloads always ask.

### Computer control
- Off by default. An admin must allow it for the user's role (§9), and the user must turn it on.
- The user approves each app Claude may control. Browsers are view-only (Claude uses browser tabs instead), and terminals allow clicks only.
- While Claude is in control, an always-on-top banner shows "Claude is controlling your computer — Esc to stop". A global stop shortcut works too.
- Password managers, system security settings and banking apps are blocked.
- Screenshots go only to the model, through LiteLLM, and are not stored on the server.

### Everything
- Every approval, denial, command and file change is sent to the server audit log, without file contents or secrets.
- Secret redaction (`redaction.py` rules) runs in the app before events are uploaded.

## 8. Accounts, tokens and keys

- **Sign-in:** the same username and password. The token is stored with `safeStorage`, so the user stays signed in after a restart. Signing out deletes it.
- **Device registration:** on first sign-in the app registers the device (`POST /devices`: name, OS, app version). Admins can see devices and revoke them.
- **Model access:** for this-computer sessions the server issues a **device-scoped LiteLLM virtual key**, valid for 24 hours and limited to the user's budget and models. The user's real Claude key stays on the server and is used only inside LiteLLM, as now.
- **Revocation:** deactivating a user or revoking a device deletes its virtual keys at once.

## 9. Server changes

| Change | Details |
|---|---|
| Public LiteLLM endpoint | Apache: `https://<host>/llm/` → `127.0.0.1:4000`, TLS only, virtual keys only (the master key is never accepted from outside) |
| `coding_sessions.location` | `server` or `local`; nullable `device_id` |
| `devices` table | id, user, name, OS, app version, last seen, revoked |
| `POST /devices`, `GET /devices`, `DELETE /devices/{id}` | Register, list and revoke devices |
| `POST /sessions/{id}/device-key` | Short-lived virtual key for a local session |
| `POST /sessions/{id}/events` | Local sessions upload events (validated, size-limited, redacted) |
| Desktop policy per role | Allowed: local sessions, terminal, browser tabs, computer control, extra blocked folders, extra always-ask commands. Served with `/users/me` |
| Admin UI | Devices page; "Desktop permissions" section on roles |
| Minimum app version | The server refuses app versions below a configured minimum |
| CORS / origin | Accept the app's custom origin (`app://laconic`) |

## 10. Repository layout

```
desktop/
  package.json            electron, electron-builder, node-pty, nut-js, claude-agent-sdk
  electron-builder.yml
  src/main/               windows, menus, tray, updates, deep links, IPC handlers
  src/main/permissions/   permission broker and policy
  src/agent-host/         Claude Agent SDK runner (utility process)
  src/pty-host/           terminals (utility process)
  src/browser/            browser tab manager
  src/computer/           screenshots and input
  src/preload/            contextBridge API (typed)
  src/shared/             IPC types shared with the frontend
  build/                  icons, entitlements (macOS), installer scripts
frontend/
  src/platform/           "web" and "desktop" adapters; desktop-only UI checks window.laconic
```

The frontend builds once. A `platform` adapter decides whether the Files, Terminal and Git tabs call the server API or the desktop IPC.

## 11. Operating-system details

### Windows
- Installer: NSIS `.exe` (per user, no admin rights needed) and MSI for company-wide rollout.
- Signing: Authenticode certificate (EV recommended, to avoid SmartScreen warnings).
- Terminal: ConPTY; shells: PowerShell 7, Windows PowerShell, cmd, Git Bash, WSL if installed.
- Computer control works on the normal desktop. It cannot control UAC prompts or apps running as Administrator; this is intended.

### macOS
- DMG and ZIP, universal (Apple silicon + Intel).
- Signing and notarization: Apple Developer ID, hardened runtime, entitlements for JIT (Electron).
- Users must grant **Screen Recording** and **Accessibility** in System Settings for computer control. The app shows a guided setup screen and checks the grants before Claude starts.
- Terminal: zsh by default.

### Linux
- AppImage (any distribution), `.deb` and `.rpm`.
- Signing: GPG-signed packages and an apt/yum repository, or AppImage with a signature.
- Computer control works fully on **X11**. On **Wayland**, screenshots use the desktop portal (the user approves each time) and mouse/keyboard control is limited. The app explains this and suggests an X11 session if full control is needed.
- Secure storage needs libsecret (GNOME Keyring or KWallet). Without it, the app asks for sign-in at each start.

## 12. Updates and releases

- Channels: `stable` and `beta`. Admins choose which one each role gets.
- `electron-updater` checks the release server on start and every 4 hours, downloads in the background, and installs on restart. Update files are signed and verified.
- The server can force a minimum version (§9).
- CI (GitHub Actions or your own runners) builds on Windows, macOS and Linux runners, signs, notarizes, runs the end-to-end tests and publishes.

## 13. Testing

| Level | What |
|---|---|
| Unit | Permission broker (paths, symlinks, blocked folders, command rules), IPC validation, event conversion, redaction |
| Integration | Agent host against a fake Anthropic server through a test LiteLLM (as the backend e2e test does); PTY host; file watcher |
| End to end | Playwright for Electron on all three OSes: sign in, every website page, a server session, a local session that edits a file and asks for approval, terminal, browser tab, update flow |
| Security | Renderer has no Node access; IPC rejects unknown channels and bad arguments; browser tabs cannot read the app token; computer control refuses blocked apps; path traversal attempts fail |
| Manual | macOS permission prompts, Wayland, Windows SmartScreen, installers on clean machines |

## 14. Phases

| Phase | Result | Time (one developer with Claude) |
|---|---|---|
| 0. Decisions and setup | Answers to §16; signing certificates ordered (they can take weeks); `desktop/` scaffold; CI building empty apps on 3 OSes | 1 week |
| 1. Website in a window | Every website page works in the app; sign-in kept in keychain; menus, tray, deep links, notifications; installers for 3 OSes | 1–2 weeks |
| 2. Server changes | Devices, session location, device keys, event upload, desktop policy, public LiteLLM endpoint, admin pages | 2 weeks |
| 3. This-computer sessions | Local agent, folders, permission broker, local Files/Search/Changes/editor, approvals, audit upload | 3 weeks |
| 4. Terminal tabs | Real shells, several tabs, Claude can run commands with approvals | 1 week |
| 5. Browser tabs | Browser tabs, `localhost` preview, Claude page tools with per-site permission | 1–2 weeks |
| 6. Computer control | Screenshots, input, per-app approval, stop banner, macOS permission setup, Wayland handling | 3 weeks |
| 7. Release | Signing, notarization, auto-update, beta channel, docs, rollout to a pilot group | 1–2 weeks |

Total: about 13–16 weeks. Phases 4 and 5 can run in parallel with phase 3 once the permission broker exists.

## 15. Risks

| Risk | Mitigation |
|---|---|
| Computer control does something harmful | Off by default, per-app approval, blocked apps, visible banner, instant stop, full audit |
| A virtual key leaks from a user's PC | Device-scoped, 24-hour, budget-limited, revocable |
| Different behaviour across OSes | End-to-end tests on all three in CI; pilot group on each OS |
| Code signing delays | Order certificates in phase 0 |
| Wayland limits | Documented; X11 fallback; browser tabs and terminal still work |
| Users expect server files and local files to sync | Clear labels; sync is a later feature (§17) |
| Electron security mistakes | contextIsolation, sandbox, no remote content in the app window, strict CSP, IPC allow-list, Electron fuses, security review before release |

## 16. Decisions needed before starting

1. Which roles may use this-computer sessions, the terminal, browser tabs and computer control?
2. Should we buy Windows EV and Apple Developer certificates, and under which company name?
3. Where are installers and updates hosted: on your server, or in GitHub Releases?
4. Is it acceptable that local file contents are not stored on the server, only the session history?
5. Which Linux distributions must be supported officially?
6. Can the LiteLLM gateway be reachable from users' PCs (through Apache, HTTPS) or only from the office network or VPN?

## 17. Later (not in this plan)

- Sync between a local folder and the server workspace.
- Run a server session's dev server and view it in a browser tab through a secure tunnel.
- Offline mode with queued messages.
- Mobile companion app for approvals.
