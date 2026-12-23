# Laconic AI Workspace Desktop

The website running as a desktop app (phase 1 of [the desktop plan](../docs/desktop-app-plan.md)),
plus access to folders on this computer.

## What it does

- Bundles the website, so every page works as it does in the browser. Sessions still run on the server.
- Asks for the server address on first start (**File → Change server…** to change it later).
- Keeps you signed in until the sign-in expires, with the token encrypted by the operating system.
- Tray icon, system notification when Claude waits for approval, and links:
  `laconic://session/<id>` and `laconic://projects/<id>` (installed app only).

## Folders on this computer

Claude still runs on the server. It can ask to list, read, search, create or edit files on this
computer. Name a path in the chat: if it is not shared yet, the app asks whether to allow it once,
share that folder for the session, or always share it. **PC folders** lists and removes shared
folders, and can add one ahead of time.

- The app asks in a native dialog before each use. Reading can be allowed for one folder for the rest
  of the session; every change is asked.
- Windows, program, AppData and credential folders (`.ssh`, `.aws`, …) cannot be reached. Files such
  as `.env` or `*.pem` are asked every time and skipped by search.
- No deleting and no running programs. Text files only: 200 KB to read, 500 KB to write.
- Works only while the session is open in the app.
- **What Claude reads goes through the server to the model, and is saved in the session history.**

Running Claude Code on this computer, a local terminal, browser tabs and computer control are
**not built yet**.

## How it connects

The window only loads files shipped inside the app, from `app://laconic`. The desktop app sends
`/api` requests to your server itself, and WebSockets go to it directly. The server needs no changes.
Reload shortcuts are turned off. A packaged app checks for a newer installer on start and every
4 hours, then offers to download and open it. **File → Check for updates…** does the same check.
Clicking a chat link opens it in the right-side Preview panel. Clicking a file path opens that file
in the same panel.

When the server has `MCP_CONNECT_PROXY_URL` and `MCP_CONNECT_PROXY_PASSWORD`, MCP sign-in opens in
an app window and Claude's MCP requests leave through that company tunnel. Closing the app stops
that tunnel use. The user's normal browser stays on their own IP.

Gmail, Drive, Sheets, and Calendar need `GOOGLE_MCP_CLIENT_ID` and `GOOGLE_MCP_CLIENT_SECRET` on the
server. Create a Google Web OAuth client, select **Use this client for an AI-powered agent**, and add
the redirect URI `http://localhost:19876/callback`. Claude's own Gmail sign-in uses Anthropic's app,
which Laconic cannot reuse.

## Develop

Needs Node 24 and the frontend dependencies (`yarn install` in `frontend/`).

```powershell
npm install
```

```powershell
npm run build:web
```

```powershell
npm start
```

`npm test` runs the unit tests. `npm run test:smoke` starts the app against a throwaway local server.

## Build an installer

```powershell
npm run dist
```

The result is in `desktop/release/`. The **Desktop app** GitHub workflow builds the
macOS, Linux, and Windows installers. `build.bat` still builds the Windows installer
on a local Windows machine.

Installers are not signed with an Apple Developer ID or a Windows Authenticode certificate.
macOS still asks the user to allow the app in Privacy & Security, and Windows SmartScreen
shows More info → Run anyway, until those certificates are added. The Mac build does
re-sign itself after Electron's security flags are written, so Apple silicon can launch it.
