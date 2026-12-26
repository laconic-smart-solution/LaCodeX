// The only bridge between the web page and the computer. Keep it small.
// Sandboxed preloads cannot import local files, so the channel names are spelled out.
import { contextBridge, ipcRenderer } from 'electron';

const initial = ipcRenderer.sendSync('desktop:init') as {
  productVersion?: string;
  serverUrl: string | null;
  token: { token: string; expiresAt: number; refreshToken?: string | null } | null;
};

contextBridge.exposeInMainWorld('laconicDesktop', {
  platform: process.platform,
  productVersion: initial.productVersion,
  serverUrl: initial.serverUrl,
  savedToken: initial.token,
  saveToken: (token: string, expiresAt: number, refreshToken?: string | null) =>
    ipcRenderer.send('desktop:save-token', { token, expiresAt, refreshToken }),
  clearToken: () => ipcRenderer.send('desktop:clear-token'),
  /** Called for laconic:// links, including one that started the app. */
  onOpenLink: (callback: (link: { kind: string; id: string }) => void) => {
    const listener = (_event: unknown, link: { kind: string; id: string }) => callback(link);
    ipcRenderer.on('desktop:open-link', listener);
    ipcRenderer.send('desktop:ready-for-links');
    return () => ipcRenderer.removeListener('desktop:open-link', listener);
  },
  focusWindow: () => ipcRenderer.send('desktop:focus'),
  openWindow: (route: string) => ipcRenderer.invoke('desktop:open-window', route),
  settings: {
    get: () => ipcRenderer.invoke('desktop:settings-get'),
    set: (patch: { runOnStartup?: boolean; keepInTray?: boolean }) => ipcRenderer.invoke('desktop:settings-set', patch),
    setZoom: (percent: number) => ipcRenderer.invoke('desktop:settings-zoom', percent),
    checkUpdates: () => ipcRenderer.invoke('desktop:settings-check-updates'),
  },
  updates: {
    status: () => ipcRenderer.invoke('desktop:update-status'),
    apply: () => ipcRenderer.invoke('desktop:update-apply'),
    onStatus: (callback: (status: { state: string; build: number; current: number }) => void) => {
      const listener = (_event: unknown, status: { state: string; build: number; current: number }) => callback(status);
      ipcRenderer.on('desktop:update-status', listener);
      return () => ipcRenderer.removeListener('desktop:update-status', listener);
    },
  },
  /** Claude's access to folders on this computer; the app asks the user before each use. */
  pc: {
    request: (value: { sessionId: string; op: string; args: unknown; timeoutSeconds: number }) =>
      ipcRenderer.invoke('desktop:pc-request', value),
    folders: () => ipcRenderer.invoke('desktop:pc-grants'),
    addFolder: () => ipcRenderer.invoke('desktop:pc-add'),
    removeFolder: (folder: string) => ipcRenderer.invoke('desktop:pc-remove', folder),
  },
  /** Local ("On this computer") Claude Code agent sessions. Secrets stay in Main Process. */
  localAgent: {
    checkRuntime: () => ipcRenderer.invoke('desktop:local-check'),
    pickFolder: () => ipcRenderer.invoke('desktop:local-pick-folder'),
    registerDevice: () => ipcRenderer.invoke('desktop:local-register-device'),
    deviceInfo: () => ipcRenderer.invoke('desktop:local-device-info'),
    startSession: (params: {
      sessionId: string;
      projectFolder: string;
      model: string;
      permissionMode: 'default' | 'acceptEdits' | 'plan' | 'auto';
      allowAcceptEdits: boolean;
      deviceId?: string;
    }) => ipcRenderer.invoke('desktop:local-start', params),
    sendPrompt: (sessionId: string, content: string, files?: Array<{ name: string; data: ArrayBuffer }>) =>
      ipcRenderer.invoke('desktop:local-prompt', sessionId, content, files),
    attachments: true,
    mcp: {
      list: () => ipcRenderer.invoke('desktop:mcp-list'),
      add: (server: unknown) => ipcRenderer.invoke('desktop:mcp-add', server),
      remove: (name: string) => ipcRenderer.invoke('desktop:mcp-remove', name),
      search: (query: string) => ipcRenderer.invoke('desktop:mcp-search', query),
      connect: (name: string) => ipcRenderer.invoke('desktop:mcp-connect', name),
      authorize: (sessionId: string, name: string) => ipcRenderer.invoke('desktop:mcp-authorize', sessionId, name),
    },
    decideApproval: (
      sessionId: string,
      approvalId: string,
      decision: 'approve' | 'deny',
      message?: string,
    ) => ipcRenderer.invoke('desktop:local-approval', sessionId, approvalId, decision, message),
    setPermissionMode: (sessionId: string, mode: 'default' | 'acceptEdits' | 'plan' | 'auto') =>
      ipcRenderer.invoke('desktop:local-mode', sessionId, mode),
    setModel: (sessionId: string, model: string) => ipcRenderer.invoke('desktop:local-model', sessionId, model),
    fork: (sessionId: string, eventId: string, title: string) =>
      ipcRenderer.invoke('desktop:local-fork', sessionId, eventId, title),
    interrupt: (sessionId: string) => ipcRenderer.invoke('desktop:local-interrupt', sessionId),
    stop: (sessionId: string) => ipcRenderer.invoke('desktop:local-stop', sessionId),
    listFiles: (folder: string, relPath?: string) =>
      ipcRenderer.invoke('desktop:local-files', folder, relPath),
    readFile: (folder: string, relPath: string) =>
      ipcRenderer.invoke('desktop:local-read', folder, relPath),
    readImage: (folder: string, relPath: string) =>
      ipcRenderer.invoke('desktop:local-read-image', folder, relPath),
    gitChanges: (folder: string) => ipcRenderer.invoke('desktop:local-git-changes', folder),
    gitDiff: (folder: string, relPath?: string) =>
      ipcRenderer.invoke('desktop:local-git-diff', folder, relPath),
    onEvent: (callback: (event: unknown) => void) => {
      const listener = (_event: unknown, payload: unknown) => callback(payload);
      ipcRenderer.on('desktop:local-event', listener);
      return () => ipcRenderer.removeListener('desktop:local-event', listener);
    },
    onState: (callback: (state: { sessionId: string; state: string; error?: string; exitCode?: number }) => void) => {
      const listener = (
        _event: unknown,
        payload: { sessionId: string; state: string; error?: string; exitCode?: number },
      ) => callback(payload);
      ipcRenderer.on('desktop:local-state', listener);
      return () => ipcRenderer.removeListener('desktop:local-state', listener);
    },
  },
  terminal: {
    open: (sessionId: string, folder: string, cols: number, rows: number) =>
      ipcRenderer.invoke('desktop:terminal-open', sessionId, folder, cols, rows),
    input: (sessionId: string, data: string) => ipcRenderer.send('desktop:terminal-input', sessionId, data),
    resize: (sessionId: string, cols: number, rows: number) =>
      ipcRenderer.send('desktop:terminal-resize', sessionId, cols, rows),
    close: (sessionId: string) => ipcRenderer.send('desktop:terminal-close', sessionId),
    onData: (callback: (chunk: { sessionId: string; data: string; from: number }) => void) => {
      const listener = (_event: unknown, chunk: { sessionId: string; data: string; from: number }) => callback(chunk);
      ipcRenderer.on('desktop:terminal-data', listener);
      return () => ipcRenderer.removeListener('desktop:terminal-data', listener);
    },
    onExit: (callback: (end: { sessionId: string; exitCode: number }) => void) => {
      const listener = (_event: unknown, end: { sessionId: string; exitCode: number }) => callback(end);
      ipcRenderer.on('desktop:terminal-exit', listener);
      return () => ipcRenderer.removeListener('desktop:terminal-exit', listener);
    },
  },
  setServer: (value: string, allowPlainText: boolean) =>
    ipcRenderer.invoke('desktop:set-server', value, allowPlainText),
  preview: {
    open: (url: string) => ipcRenderer.invoke('desktop:preview-open', url),
    setBounds: (bounds: { x: number; y: number; width: number; height: number }) =>
      ipcRenderer.invoke('desktop:preview-bounds', bounds),
    back: () => ipcRenderer.invoke('desktop:preview-back'),
    forward: () => ipcRenderer.invoke('desktop:preview-forward'),
    reload: () => ipcRenderer.invoke('desktop:preview-reload'),
    close: () => ipcRenderer.invoke('desktop:preview-close'),
    onState: (
      callback: (state: { url: string; title: string; canGoBack: boolean; canGoForward: boolean }) => void,
    ) => {
      const listener = (
        _event: unknown,
        state: { url: string; title: string; canGoBack: boolean; canGoForward: boolean },
      ) => callback(state);
      ipcRenderer.on('desktop:preview-state', listener);
      return () => ipcRenderer.removeListener('desktop:preview-state', listener);
    },
  },
  /** Page API calls leave from the desktop app, not from the window's network stack. */
  apiRequest: (value: {
    method: string;
    path: string;
    headers: Record<string, string>;
    body?: ArrayBuffer;
    timeoutMs?: number;
  }) => ipcRenderer.invoke('desktop:api', value),
});
