// Present only inside the desktop app (desktop/src/preload.ts); undefined in a browser.
export interface DesktopLink {
  kind: 'session' | 'projects';
  id: string;
}

export interface PcRequestFrame {
  request_id: string;
  op: string;
  args: Record<string, unknown>;
  timeout_seconds: number;
}

/** Folders on this computer that Claude may ask to use; the app asks before each use. */
export interface DesktopPc {
  request: (value: {
    sessionId: string;
    op: string;
    args: Record<string, unknown>;
    timeoutSeconds: number;
  }) => Promise<{ ok: true; result: string } | { ok: false; error: string }>;
  folders: () => Promise<string[]>;
  addFolder: () => Promise<string[]>;
  removeFolder: (folder: string) => Promise<string[]>;
}

export type LocalPermissionMode = 'default' | 'acceptEdits' | 'plan' | 'auto';

export interface LocalRuntimeCheck {
  ok: boolean;
  sdkFound: boolean;
  shellFound: boolean;
  platform: string;
  issues: string[];
}

export interface LocalTreeNode {
  path: string;
  name: string;
  type: 'file' | 'directory';
  size: number;
  children?: LocalTreeNode[];
}

export interface LocalGitChange {
  status: string;
  path: string;
}

export interface LocalGitInfo {
  isRepo: boolean;
  branch: string;
  files: LocalGitChange[];
  /** Missing in desktop builds before change counts. */
  additions?: number;
  deletions?: number;
}

export interface LocalSessionEventPayload {
  event_id: string;
  session_id: string;
  sequence: number | null;
  type: string;
  data: Record<string, unknown>;
  created_at: string;
  ephemeral?: boolean;
}

export interface LocalHostStatePayload {
  sessionId: string;
  state: 'connected' | 'disconnected' | 'error' | string;
  error?: string;
  exitCode?: number;
}

export interface McpServerInput {
  name: string;
  type: 'stdio' | 'http';
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
}

/** One connector the desktop app found in Claude's directory or its own short list. */
export interface ConnectorMatch {
  id: string;
  name: string;
  serverName: string;
  url: string;
  tier: 'builtin' | 'anthropic' | 'partner' | 'community';
  oneLiner: string;
}

/** A saved server as the page may see it: secret values are never included. */
export interface McpServerSummary {
  name: string;
  type: 'stdio' | 'http';
  command?: string;
  args?: string[];
  url?: string;
  envKeys: string[];
  headerKeys: string[];
}

/** Local ("On this computer") Claude Code host controlled by Electron Main Process. */
export interface DesktopLocalAgent {
  checkRuntime: () => Promise<LocalRuntimeCheck>;
  pickFolder: () => Promise<
    { ok: true; folder: string } | { ok: false; canceled?: boolean; error?: string }
  >;
  registerDevice: () => Promise<
    { ok: true; deviceId: string; name: string; platform: string } | { ok: false; error: string }
  >;
  deviceInfo: () => Promise<{ deviceId: string | null; name: string; platform: string }>;
  startSession: (params: {
    sessionId: string;
    projectFolder: string;
    model: string;
    permissionMode: LocalPermissionMode;
    allowAcceptEdits: boolean;
    deviceId?: string;
  }) => Promise<{ ok: true } | { ok: false; code?: string; error: string }>;
  sendPrompt: (
    sessionId: string,
    content: string,
    files?: Array<{ name: string; data: ArrayBuffer }>,
  ) => Promise<{ ok: boolean; error?: string }>;
  /** Set by desktop builds whose sendPrompt accepts files. */
  attachments?: boolean;
  /** MCP servers for local sessions; present in desktop builds that support them. */
  mcp?: {
    list: () => Promise<McpServerSummary[]>;
    add: (server: McpServerInput) => Promise<{ ok: true } | { ok: false; error: string }>;
    remove: (name: string) => Promise<{ ok: boolean }>;
    search?: (query: string) => Promise<ConnectorMatch[]>;
    connect?: (name: string) => Promise<{ ok: true; name?: string; title?: string } | { ok: false; error: string }>;
    authorize?: (sessionId: string, name: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  };
  decideApproval: (
    sessionId: string,
    approvalId: string,
    decision: 'approve' | 'deny',
    message?: string,
  ) => Promise<{ ok: boolean; error?: string }>;
  setPermissionMode: (
    sessionId: string,
    mode: LocalPermissionMode,
  ) => Promise<{ ok: boolean; mode?: LocalPermissionMode }>;
  /** Used from the next message. Missing in desktop builds before model switching. */
  setModel?: (sessionId: string, model: string) => Promise<{ ok: boolean }>;
  /** Missing in desktop builds before "Fork from here". */
  fork?: (
    sessionId: string,
    eventId: string,
    title: string,
  ) => Promise<{ ok: true; sessionId: string } | { ok: false; error: string }>;
  interrupt: (sessionId: string) => Promise<{ ok: boolean }>;
  stop: (sessionId: string) => Promise<{ ok: boolean }>;
  listFiles: (
    folder: string,
    relPath?: string,
  ) => Promise<{ root: LocalTreeNode; truncated: boolean; entries: number }>;
  readFile: (
    folder: string,
    relPath: string,
  ) => Promise<{ path: string; content: string; size: number; sensitive: boolean }>;
  /** Missing in desktop builds before local image preview. */
  readImage?: (
    folder: string,
    relPath: string,
  ) => Promise<{ path: string; mimeType: string; dataUrl: string; size: number }>;
  gitChanges: (
    folder: string,
  ) => Promise<LocalGitInfo>;
  gitDiff: (
    folder: string,
    relPath?: string,
  ) => Promise<{ diff: string; original: string | null; modified: string | null }>;
  onEvent: (callback: (event: LocalSessionEventPayload) => void) => () => void;
  onState: (callback: (state: LocalHostStatePayload) => void) => () => void;
}

export interface DesktopBridge {
  /** Missing in desktop app 0.1. */
  pc?: DesktopPc;
  /** Present in desktop builds with local Claude Code support. */
  localAgent?: DesktopLocalAgent;
  productVersion?: string;
  platform: string;
  serverUrl: string | null;
  /** Present in desktop builds that open chat links in a right-side browser pane. */
  preview?: {
    open: (url: string) => Promise<{ ok: true } | { ok: false; error: string }>;
    setBounds: (bounds: { x: number; y: number; width: number; height: number }) => Promise<void>;
    back: () => Promise<void>;
    forward: () => Promise<void>;
    reload: () => Promise<void>;
    close: () => Promise<void>;
    onState: (
      callback: (state: { url: string; title: string; canGoBack: boolean; canGoForward: boolean }) => void,
    ) => () => void;
  };
  /** Missing in desktop builds before the Terminal panel. One shell per chat and window. */
  terminal?: {
    open: (
      sessionId: string,
      folder: string,
      cols: number,
      rows: number,
    ) => Promise<{ ok: true; replay: string; total: number } | { ok: false; error: string }>;
    input: (sessionId: string, data: string) => void;
    resize: (sessionId: string, cols: number, rows: number) => void;
    close: (sessionId: string) => void;
    onData: (callback: (chunk: { sessionId: string; data: string; from: number }) => void) => () => void;
    onExit: (callback: (end: { sessionId: string; exitCode: number }) => void) => () => void;
  };
  /** Present in desktop builds that send API calls from the app process. */
  apiRequest?: (value: {
    method: string;
    path: string;
    headers: Record<string, string>;
    body?: ArrayBuffer;
    timeoutMs?: number;
  }) => Promise<{
    ok: boolean;
    status: number;
    headers: Record<string, string>;
    body: ArrayBuffer | Uint8Array;
    error?: string;
  }>;
  savedToken: { token: string; expiresAt: number; refreshToken?: string | null } | null;
  saveToken: (token: string, expiresAt: number, refreshToken?: string | null) => void;
  clearToken: () => void;
  onOpenLink: (callback: (link: DesktopLink) => void) => () => void;
  focusWindow: () => void;
  /** Missing in desktop builds before session windows. */
  openWindow?: (route: string) => Promise<{ ok: boolean }>;
  /** Missing in desktop builds before settings. */
  settings?: {
    get: () => Promise<{ runOnStartup: boolean; keepInTray: boolean }>;
    set: (patch: { runOnStartup?: boolean; keepInTray?: boolean }) => Promise<{ runOnStartup: boolean; keepInTray: boolean }>;
    setZoom: (percent: number) => Promise<void>;
    checkUpdates: () => Promise<void>;
  };
  /** Missing in desktop builds before in-app updates. */
  updates?: {
    status: () => Promise<{ state: 'idle' | 'downloading' | 'ready' | 'installing'; build: number; current: number }>;
    apply: () => Promise<{ ok: true } | { ok: false; error: string }>;
    onStatus: (
      callback: (status: { state: 'idle' | 'downloading' | 'ready' | 'installing'; build: number; current: number }) => void,
    ) => () => void;
  };
}

declare global {
  interface Window {
    laconicDesktop?: DesktopBridge;
  }
}

export function getDesktop(): DesktopBridge | undefined {
  return typeof window === 'undefined' ? undefined : window.laconicDesktop;
}

/** A system notification, only in the desktop app and only while it is in the background. */
export function notifyInBackground(title: string, body: string): void {
  const desktop = getDesktop();
  if (!desktop || document.hasFocus() || typeof Notification === 'undefined') return;
  const note = new Notification(title, { body });
  note.onclick = () => desktop.focusWindow();
}
