# Laconic AI Workspace Desktop

Phase 1 of [the desktop plan](../docs/desktop-app-plan.md): the website running as a desktop app.

## What it does

- Bundles the website, so every page works as it does in the browser. Sessions still run on the server.
- Asks for the server address on first start (**File → Change server…** to change it later).
- Keeps you signed in until the sign-in expires, with the token encrypted by the operating system.
- Tray icon, system notification when Claude waits for approval, and links:
  `laconic://session/<id>` and `laconic://projects/<id>` (installed app only).

Local folders, a local terminal, browser tabs and computer control are **not built yet** (phases 3 to 6).

## How it connects

The window only loads files shipped inside the app, from `app://laconic`. Requests to `/api` are
forwarded to your server, and WebSockets go to it directly. The server needs no changes.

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

The result is in `desktop/release/`. Build each system's installer on that system: the
**Desktop app** GitHub workflow does all three.

Installers are not code-signed yet. Windows SmartScreen shows a warning (More info → Run anyway),
and macOS requires right-click → Open, or may refuse the app until it is signed and notarized.
