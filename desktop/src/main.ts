import {
  app,
  BrowserWindow,
  ipcMain,
  Menu,
  nativeImage,
  net,
  session,
  shell,
  Tray,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  type MenuItemConstructorOptions,
} from 'electron';
import path from 'node:path';
import {
  checkLocalRuntime,
  decideLocalApproval,
  ensureRegisteredDevice,
  getDeviceSummary,
  getLocalChanges,
  getLocalDiff,
  getLocalFileContent,
  getLocalImageContent,
  hasPendingLocalWork,
  getLocalFiles,
  forkLocalSession,
  interruptLocalSession,
  pickProjectFolder,
  authorizeLocalMcp,
  loadGoogleMcpAuth,
  sendLocalPrompt,
  setLocalModel,
  setLocalPermissionMode,
  startLocalSession,
  stopAllLocalSessionsSync,
  stopLocalSession,
} from './local/manager';
import { addMcpServer, connectBuiltin, listMcpSummaries, removeMcpServer, searchCatalog } from './local/mcpStore';
import type { LocalPermissionMode } from './local/types';
import { proxyApiRequest } from './apiProxy';
import {
  closePreview,
  isPreviewContents,
  openPreview,
  previewBack,
  previewForward,
  previewReload,
  setPreviewBounds,
} from './preview';
import { addGrant, handlePcRequest, listGrants, removeGrant } from './pc/access';
import { handleScheme, registerScheme } from './protocol';
import { productVersion } from './productVersion';
import { closeTerminal, closeTerminals, openTerminal, resizeTerminal, writeTerminal } from './terminal';
import { loadDesktopSettings, saveDesktopSettings } from './desktopSettings';
import { applyUpdate, cancelUpdateQuit, checkAfterSignIn, checkForUpdate, resetUpdates, startUpdateChecks, updateStatus } from './update';
import { clearToken, getServerUrl, loadToken, saveToken, setServerUrl } from './store';
import {
  APP_ORIGIN,
  type DeepLink,
  isApiPath,
  isAppUrl,
  isPlainTextRemote,
  normalizeServerUrl,
  parseDeepLink,
  SETUP_PATH,
} from './urls';

const root = app.getAppPath();
const webDir = app.isPackaged
  ? path.join(process.resourcesPath, 'web')
  : path.join(root, '..', 'frontend', 'dist');
const iconPath = path.join(root, 'static', 'icon.png');

// The folder keeps the app's earlier name, so sign-ins and local chats survive the rename to V Ai.
// LACONIC_USER_DATA lets tests run beside a real install without touching its saved sign-in.
app.setPath('userData', process.env.LACONIC_USER_DATA || path.join(app.getPath('appData'), 'Laconic AI Workspace'));

let window: BrowserWindow | null = null;
let quitting = false;
let tray: Tray | null = null;
let pendingLink: DeepLink | null = null;
let linksReady = false;

function startUrl(): string {
  return `${APP_ORIGIN}${getServerUrl() ? '/' : SETUP_PATH}`;
}

function showWindow(): void {
  if (!window) return createWindow();
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

function openLink(value: string): void {
  const link = parseDeepLink(value);
  if (!link) return;
  pendingLink = link;
  showWindow();
  flushLink();
}

function flushLink(): void {
  if (!window || !linksReady || !pendingLink) return;
  window.webContents.send('desktop:open-link', pendingLink);
  pendingLink = null;
}

function createWindow(): void {
  linksReady = false;
  window = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 760,
    minHeight: 560,
    backgroundColor: '#0b0c10',
    icon: iconPath,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webviewTag: false,
      spellcheck: true,
    },
  });
  window.once('ready-to-show', () => window?.show());
  window.on('close', (event) => {
    if (!quitting && loadDesktopSettings().keepInTray) {
      event.preventDefault();
      window?.hide();
    }
  });
  window.on('closed', () => {
    closePreview();
    window = null;
  });
  window.webContents.on('did-start-navigation', (details) => {
    if (details.isMainFrame && !details.isSameDocument) linksReady = false;
  });
  void window.loadURL(startUrl());
}

function openAppWindow(route: string): void {
  const child = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 760,
    minHeight: 560,
    backgroundColor: '#0b0c10',
    icon: iconPath,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webviewTag: false,
      spellcheck: true,
    },
  });
  child.once('ready-to-show', () => child.show());
  void child.loadURL(`${APP_ORIGIN}${route}`);
}

/** The window only ever shows the app itself; web links open in the user's browser. */
function lockDownContents(): void {
  const openOutside = (url: string) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
  };
  app.on('web-contents-created', (_event, contents) => {
    contents.on('will-prevent-unload', () => {
      if (quitting && isAppUrl(contents.getURL())) {
        quitting = false;
        cancelUpdateQuit();
      }
    });
    contents.setWindowOpenHandler(({ url }) => {
      if (isPreviewContents(contents)) return { action: 'deny' };
      openOutside(url);
      return { action: 'deny' };
    });
    contents.on('will-navigate', (event, url) => {
      if (isPreviewContents(contents)) return;
      if (isAppUrl(url) && !isApiPath(new URL(url).pathname)) return;
      event.preventDefault();
      openOutside(url);
    });
    contents.on('will-attach-webview', (event) => event.preventDefault());
    contents.on('before-input-event', (event, input) => {
      if (isPreviewContents(contents) || input.type !== 'keyDown') return;
      const key = input.key.toLowerCase();
      if (key === 'f5' || ((input.control || input.meta) && key === 'r')) event.preventDefault();
    });
  });
}

/** Needs the app to be ready. */
function limitPermissions(): void {
  const allowed = new Set(['notifications', 'clipboard-sanitized-write', 'clipboard-read']);
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback) => {
    callback(allowed.has(permission) && isAppUrl(contents.getURL()));
  });
  session.defaultSession.setPermissionCheckHandler(
    (_contents, permission, origin) => allowed.has(permission) && isAppUrl(origin),
  );
}

function fromApp(event: IpcMainEvent | IpcMainInvokeEvent): boolean {
  const url = event.senderFrame?.url;
  return Boolean(url && isAppUrl(url) && event.senderFrame === event.sender.mainFrame);
}

function fromSetup(event: IpcMainInvokeEvent): boolean {
  return fromApp(event) && new URL(event.senderFrame!.url).pathname === SETUP_PATH;
}

function registerIpc(): void {
  ipcMain.on('desktop:init', (event) => {
    event.returnValue = fromApp(event)
      ? { serverUrl: getServerUrl(), token: loadToken(), productVersion: productVersion(root) }
      : { serverUrl: null, token: null };
  });
  ipcMain.on('desktop:save-token', (event, value: unknown) => {
    const data = value as { token?: unknown; expiresAt?: unknown; refreshToken?: unknown } | null;
    if (!fromApp(event) || typeof data?.token !== 'string' || data.token.length > 16384) return;
    if (typeof data.expiresAt !== 'number') return;
    const refreshToken =
      typeof data.refreshToken === 'string' && data.refreshToken.length > 0 && data.refreshToken.length <= 16384
        ? data.refreshToken
        : null;
    saveToken({ token: data.token, expiresAt: data.expiresAt, refreshToken });
    checkAfterSignIn();
  });
  ipcMain.on('desktop:clear-token', (event) => {
    if (fromApp(event)) {
      resetUpdates();
      stopAllLocalSessionsSync();
      closeTerminals();
      clearToken();
    }
  });
  ipcMain.on('desktop:ready-for-links', (event) => {
    if (!fromApp(event)) return;
    linksReady = true;
    flushLink();
  });
  ipcMain.on('desktop:focus', (event) => {
    if (fromApp(event)) showWindow();
  });
  ipcMain.handle('desktop:preview-open', (event, url: unknown) => {
    const target = fromApp(event) ? BrowserWindow.fromWebContents(event.sender) : null;
    if (!target) return { ok: false, error: 'Not allowed' };
    return openPreview(target, url);
  });
  ipcMain.handle('desktop:preview-bounds', (event, bounds: unknown) => {
    if (!fromApp(event)) return;
    setPreviewBounds(bounds, event.sender.getZoomFactor());
  });
  ipcMain.handle('desktop:settings-get', (event) => (fromApp(event) ? loadDesktopSettings() : { runOnStartup: false, keepInTray: true }));
  ipcMain.handle('desktop:settings-set', (event, patch: unknown) => {
    if (!fromApp(event) || !patch || typeof patch !== 'object') return loadDesktopSettings();
    const raw = patch as { runOnStartup?: unknown; keepInTray?: unknown };
    return saveDesktopSettings({
      ...(typeof raw.runOnStartup === 'boolean' ? { runOnStartup: raw.runOnStartup } : {}),
      ...(typeof raw.keepInTray === 'boolean' ? { keepInTray: raw.keepInTray } : {}),
    });
  });
  ipcMain.handle('desktop:settings-zoom', (event, percent: unknown) => {
    if (!fromApp(event) || typeof percent !== 'number' || !Number.isFinite(percent)) return;
    const factor = Math.min(1.5, Math.max(0.8, percent / 100));
    event.sender.setZoomFactor(factor);
  });
  ipcMain.handle('desktop:settings-check-updates', (event) => {
    if (fromApp(event)) void checkForUpdate(true);
  });
  ipcMain.handle('desktop:update-status', (event) => (fromApp(event) ? updateStatus() : { state: 'idle', build: 0, current: 0 }));
  ipcMain.handle('desktop:update-apply', (event) =>
    fromApp(event) ? applyUpdate(hasPendingLocalWork) : { ok: false, error: 'Not allowed' });
  ipcMain.handle('desktop:open-window', (event, route: unknown) => {
    if (!fromApp(event) || typeof route !== 'string') return { ok: false };
    if (!route.startsWith('/') || route.startsWith('//') || route.includes('\\') || route.length > 500) {
      return { ok: false };
    }
    openAppWindow(route);
    return { ok: true };
  });
  ipcMain.handle('desktop:preview-back', (event) => {
    if (fromApp(event)) previewBack();
  });
  ipcMain.handle('desktop:preview-forward', (event) => {
    if (fromApp(event)) previewForward();
  });
  ipcMain.handle('desktop:preview-reload', (event) => {
    if (fromApp(event)) previewReload();
  });
  ipcMain.handle('desktop:preview-close', (event) => {
    if (fromApp(event)) closePreview();
  });
  ipcMain.handle('desktop:api', (event, value: unknown) => {
    if (!fromApp(event) || !value || typeof value !== 'object') {
      return { ok: false, status: 403, headers: {}, body: new Uint8Array(), error: 'Not allowed' };
    }
    return proxyApiRequest(value as Record<string, unknown>);
  });

  // Claude's access to this computer: see pc/access.ts.
  const asker = (event: IpcMainInvokeEvent) => (fromApp(event) ? BrowserWindow.fromWebContents(event.sender) : null);
  ipcMain.handle('desktop:pc-request', (event, value: unknown) => {
    const target = asker(event);
    return target ? handlePcRequest(target, value) : { ok: false, error: 'Not allowed' };
  });
  ipcMain.handle('desktop:pc-grants', (event) => (asker(event) ? listGrants() : []));
  ipcMain.handle('desktop:pc-add', (event) => {
    const target = asker(event);
    return target ? addGrant(target) : [];
  });
  ipcMain.handle('desktop:pc-remove', (event, folder: unknown) => (asker(event) ? removeGrant(folder) : []));

  // Local ("On this computer") Claude Agent SDK sessions: enforced in Main Process.
  ipcMain.handle('desktop:local-check', (event) => (asker(event) ? checkLocalRuntime() : { ok: false, issues: ['Not allowed'] }));
  ipcMain.handle('desktop:local-pick-folder', (event) => {
    const target = asker(event);
    return target ? pickProjectFolder(target) : { ok: false, error: 'Not allowed' };
  });
  ipcMain.handle('desktop:local-register-device', (event) =>
    asker(event) ? ensureRegisteredDevice() : { ok: false, error: 'Not allowed' },
  );
  ipcMain.handle('desktop:local-device-info', (event) => (asker(event) ? getDeviceSummary() : null));
  ipcMain.handle('desktop:local-start', (event, value: unknown) => {
    const target = asker(event);
    if (!target || !value || typeof value !== 'object') return { ok: false, error: 'Bad request' };
    const p = value as {
      sessionId: string;
      projectFolder: string;
      model: string;
      permissionMode: LocalPermissionMode;
      allowAcceptEdits: boolean;
      deviceId?: string;
    };
    return startLocalSession(target, p);
  });
  ipcMain.handle('desktop:local-prompt', (event, sessionId: unknown, content: unknown, files: unknown) => {
    if (!asker(event) || typeof sessionId !== 'string' || typeof content !== 'string') {
      return { ok: false, error: 'Bad request' };
    }
    if (updateStatus().state === 'installing') return { ok: false, error: 'Restarting to install an update.' };
    return sendLocalPrompt(sessionId, content, files);
  });
  ipcMain.handle('desktop:mcp-list', (event) => (asker(event) ? listMcpSummaries() : []));
  ipcMain.handle('desktop:mcp-add', async (event, value: unknown) => {
    const target = asker(event);
    if (!target) return { ok: false, error: 'Not allowed' };
    await loadGoogleMcpAuth();
    return addMcpServer(target, value);
  });
  ipcMain.handle('desktop:mcp-remove', (event, name: unknown) =>
    asker(event) ? removeMcpServer(name) : { ok: false },
  );
  ipcMain.handle('desktop:mcp-search', (event, query: unknown) => (asker(event) ? searchCatalog(query) : []));
  ipcMain.handle('desktop:mcp-connect', async (event, name: unknown) => {
    if (!asker(event)) return { ok: false, error: 'Not allowed' };
    await loadGoogleMcpAuth();
    return connectBuiltin(name);
  });
  ipcMain.handle('desktop:mcp-authorize', (event, sessionId: unknown, name: unknown) => {
    if (!asker(event) || typeof sessionId !== 'string' || typeof name !== 'string') {
      return { ok: false, error: 'Bad request' };
    }
    return authorizeLocalMcp(sessionId, name);
  });
  ipcMain.handle(
    'desktop:local-approval',
    (event, sessionId: unknown, approvalId: unknown, decision: unknown, message: unknown) => {
      if (
        !asker(event) ||
        typeof sessionId !== 'string' ||
        typeof approvalId !== 'string' ||
        (decision !== 'approve' && decision !== 'deny')
      ) {
        return { ok: false, error: 'Bad request' };
      }
      return decideLocalApproval(sessionId, approvalId, decision, typeof message === 'string' ? message : undefined);
    },
  );
  ipcMain.handle('desktop:local-mode', (event, sessionId: unknown, mode: unknown) => {
    if (!asker(event) || typeof sessionId !== 'string' || typeof mode !== 'string') return { ok: false };
    return setLocalPermissionMode(sessionId, mode as LocalPermissionMode);
  });
  ipcMain.handle('desktop:local-model', (event, sessionId: unknown, model: unknown) =>
    asker(event) && typeof sessionId === 'string' && typeof model === 'string'
      ? setLocalModel(sessionId, model)
      : { ok: false },
  );
  ipcMain.handle('desktop:local-fork', (event, sessionId: unknown, eventId: unknown, title: unknown) =>
    asker(event) && typeof sessionId === 'string' && typeof eventId === 'string' && typeof title === 'string'
      ? forkLocalSession(sessionId, eventId, title)
      : { ok: false, error: 'Bad request' },
  );
  ipcMain.handle('desktop:local-interrupt', (event, sessionId: unknown) =>
    asker(event) && typeof sessionId === 'string' ? interruptLocalSession(sessionId) : { ok: false },
  );
  ipcMain.handle('desktop:local-stop', (event, sessionId: unknown) =>
    asker(event) && typeof sessionId === 'string' ? stopLocalSession(sessionId, true) : { ok: false },
  );
  ipcMain.handle('desktop:local-files', (event, folder: unknown, relPath: unknown) => {
    if (!asker(event) || typeof folder !== 'string') throw new Error('Not allowed');
    return getLocalFiles(folder, typeof relPath === 'string' ? relPath : '');
  });
  ipcMain.handle('desktop:local-read', (event, folder: unknown, relPath: unknown) => {
    if (!asker(event) || typeof folder !== 'string' || typeof relPath !== 'string') throw new Error('Not allowed');
    return getLocalFileContent(folder, relPath);
  });
  ipcMain.handle('desktop:local-read-image', (event, folder: unknown, relPath: unknown) => {
    if (!asker(event) || typeof folder !== 'string' || typeof relPath !== 'string') throw new Error('Not allowed');
    return getLocalImageContent(folder, relPath);
  });
  ipcMain.handle('desktop:local-git-changes', (event, folder: unknown) => {
    if (!asker(event) || typeof folder !== 'string') throw new Error('Not allowed');
    return getLocalChanges(folder);
  });
  ipcMain.handle('desktop:local-git-diff', (event, folder: unknown, relPath: unknown) => {
    if (!asker(event) || typeof folder !== 'string') throw new Error('Not allowed');
    return getLocalDiff(folder, typeof relPath === 'string' ? relPath : undefined);
  });

  // Terminal panel: only the app's own page can open or type into it, never Claude.
  ipcMain.handle('desktop:terminal-open', (event, sessionId: unknown, folder: unknown, cols: unknown, rows: unknown) =>
    asker(event) && typeof sessionId === 'string' && typeof folder === 'string'
      ? openTerminal(event.sender, sessionId, folder, cols, rows)
      : { ok: false, error: 'Not allowed' },
  );
  ipcMain.on('desktop:terminal-input', (event, sessionId: unknown, data: unknown) => {
    if (fromApp(event) && typeof sessionId === 'string') writeTerminal(event.sender, sessionId, data);
  });
  ipcMain.on('desktop:terminal-resize', (event, sessionId: unknown, cols: unknown, rows: unknown) => {
    if (fromApp(event) && typeof sessionId === 'string') resizeTerminal(event.sender, sessionId, cols, rows);
  });
  ipcMain.on('desktop:terminal-close', (event, sessionId: unknown) => {
    if (fromApp(event) && typeof sessionId === 'string') closeTerminal(event.sender, sessionId);
  });

  ipcMain.handle('desktop:set-server', async (event, value: unknown, allowPlain: unknown) => {
    if (!fromSetup(event) || typeof value !== 'string') return { ok: false, error: 'Not allowed' };
    const server = normalizeServerUrl(value);
    if (!server) return { ok: false, error: 'Enter an address such as https://ai.example.com' };
    if (isPlainTextRemote(server) && allowPlain !== true) {
      return { ok: false, plainText: true, error: 'This address is not encrypted.' };
    }
    try {
      const response = await net.fetch(`${server}/api/v1/health/live`, {
        signal: AbortSignal.timeout(10_000),
      });
      const type = response.headers.get('content-type') ?? '';
      if (!response.ok || !type.includes('json')) {
        return { ok: false, error: `That address answered, but it is not a V Ai server.` };
      }
    } catch {
      return { ok: false, error: `Cannot reach ${server}. Check the address and your network.` };
    }
    if (server !== getServerUrl()) resetUpdates();
    setServerUrl(server);
    void window?.loadURL(`${APP_ORIGIN}/`);
    return { ok: true };
  });
}

function buildMenus(): void {
  const mac = process.platform === 'darwin';
  const go = (route: string) => () => {
    showWindow();
    void window?.loadURL(`${APP_ORIGIN}${route}`);
  };
  const changeServer: MenuItemConstructorOptions = {
    label: 'Change server…',
    click: go(SETUP_PATH),
  };
  const checkUpdates: MenuItemConstructorOptions = {
    label: 'Check for updates…',
    click: () => {
      void checkForUpdate(true);
    },
  };
  const template: MenuItemConstructorOptions[] = [
    ...(mac ? [{ role: 'appMenu' as const }] : []),
    {
      label: 'File',
      submenu: [changeServer, checkUpdates, { type: 'separator' }, { role: mac ? 'close' : 'quit' }],
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));

  tray = new Tray(nativeImage.createFromPath(iconPath).resize({ width: 16, height: 16 }));
  tray.setToolTip('V Ai');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open V Ai', click: showWindow },
      changeServer,
      { type: 'separator' },
      { role: 'quit' },
    ]),
  );
  tray.on('click', showWindow);
}

registerScheme();

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // Windows and Linux hand links over on the command line; macOS uses open-url.
  const linkArg = (argv: string[]) => argv.find((arg) => arg.startsWith('laconic://'));
  app.on('second-instance', (_event, argv) => {
    showWindow();
    const link = linkArg(argv);
    if (link) openLink(link);
  });
  app.on('open-url', (event, url) => {
    event.preventDefault();
    if (app.isReady()) openLink(url);
    else pendingLink = parseDeepLink(url);
  });
  const first = linkArg(process.argv);
  if (first) pendingLink = parseDeepLink(first);

  lockDownContents();
  void app.whenReady().then(() => {
    app.setAppUserModelId('com.laconic.workspace');
    limitPermissions();
    if (app.isPackaged) app.setAsDefaultProtocolClient('laconic');
    handleScheme(webDir, path.join(root, 'static'));
    registerIpc();
    buildMenus();
    createWindow();
    startUpdateChecks();
    app.on('activate', showWindow);
  });
  app.on('before-quit', () => {
    quitting = true;
  });
  app.on('will-quit', () => {
    stopAllLocalSessionsSync();
    closeTerminals();
  });
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
