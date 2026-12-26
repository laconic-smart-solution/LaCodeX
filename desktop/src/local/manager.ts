// Main-process orchestrator for local ("On this computer") Claude Code sessions.
// Enforces tool policies, manages utilityProcess lifecycles, stores device tokens in safeStorage,
// uploads validated event batches to FastAPI, and kills process trees cleanly on stop/quit.
import { app, BrowserWindow, dialog, net, Notification, shell, utilityProcess, type UtilityProcess } from 'electron';
import { execFile, execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { AccessError, blockedFolders, checkGrant } from '../pc/paths';
import {
  clearSessionDeviceToken,
  getOrCreateDeviceIdentity,
  getSavedDeviceId,
  getServerUrl,
  loadSessionDeviceToken,
  loadToken,
  saveToken,
  saveDeviceIdForServer,
  saveSessionDeviceToken,
} from '../store';
import { productVersion } from '../productVersion';
import { saveAttachments } from './attachments';
import { safeAuthUrl } from './mcpAuth';
import { closeMcpAuthWindow, openMcpAuthWindow } from './mcpAuthWindow';
import { parseMcpProxy, type McpProxyConfig } from './mcpProxy';
import { rememberSessionMcpOAuth, restoreSessionMcpOAuth } from './mcpOAuthStore';
import { mcpServersForPrompt, setGoogleMcpAuth } from './mcpStore';
import { findTranscript, forkTranscript, type ForkPoint } from './forkTranscript';
import { latestSdkSessionId, loadSdkSessionId, saveSdkSessionId } from './sdkSessionStore';
import { evaluateLocalTool, sanitizePermissionMode } from './policy';
import type {
  HostToMainMessage,
  LocalApprovalRequest,
  LocalPermissionMode,
  LocalSessionEvent,
  MainToHostMessage,
} from './types';
import { getLocalGitChanges, getLocalGitDiff, listLocalTree, readLocalFile, readLocalImage } from './workspace';

interface ActiveLocalSession {
  sessionId: string;
  projectFolder: string;
  model: string;
  permissionMode: LocalPermissionMode;
  allowAcceptEdits: boolean;
  child: UtilityProcess;
  activeTurns: number;
  window: BrowserWindow;
  pendingApprovals: Map<string, { requestId: string; approval: LocalApprovalRequest }>;
  pendingMcpAuth: Map<string, (result: { ok: true } | { ok: false; error: string }) => void>;
  uploadQueue: Array<{ client_event_id: string; type: string; data: Record<string, unknown>; created_at: string }>;
  flushing?: Promise<void>;
  flushTimer: ReturnType<typeof setInterval> | null;
  sdkSessionId: string | null;
}

const sessions = new Map<string, ActiveLocalSession>();

export function hasPendingLocalWork(): boolean {
  return [...sessions.values()].some((s) =>
    s.activeTurns > 0 || s.pendingApprovals.size > 0 || s.pendingMcpAuth.size > 0 ||
    s.uploadQueue.length > 0 || Boolean(s.flushing));
}
const blocked = () => blockedFolders(app.getPath('home'), process.env, [app.getPath('userData')]);

function killProcessTree(pid: number | undefined): void {
  if (!pid) return;
  try {
    if (process.platform === 'win32') {
      execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, () => {});
    } else {
      process.kill(-pid, 'SIGTERM');
    }
  } catch {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // already exited
    }
  }
}

export function checkLocalRuntime(): {
  ok: boolean;
  sdkFound: boolean;
  shellFound: boolean;
  platform: string;
  issues: string[];
} {
  const issues: string[] = [];
  let sdkFound = false;
  try {
    require.resolve('@anthropic-ai/claude-agent-sdk');
    sdkFound = true;
  } catch {
    issues.push('Pinned @anthropic-ai/claude-agent-sdk package is missing from the desktop bundle.');
  }

  let shellFound = false;
  if (process.platform === 'win32') {
    const comspec = process.env.ComSpec || 'C:\\Windows\\System32\\cmd.exe';
    shellFound = fs.existsSync(comspec);
    if (!shellFound) issues.push('Windows command shell (cmd.exe) was not found.');
  } else {
    shellFound = fs.existsSync('/bin/sh');
    if (!shellFound) issues.push('POSIX shell (/bin/sh) was not found.');
  }

  return { ok: sdkFound && shellFound, sdkFound, shellFound, platform: process.platform, issues };
}

export async function pickProjectFolder(
  window: BrowserWindow,
): Promise<{ ok: true; folder: string } | { ok: false; canceled?: boolean; error?: string }> {
  const picked = await dialog.showOpenDialog(window, {
    title: 'Select project folder for local Claude Code session',
    buttonLabel: 'Select project folder',
    properties: ['openDirectory'],
  });
  if (picked.canceled || !picked.filePaths[0]) {
    return { ok: false, canceled: true };
  }
  try {
    const real = checkGrant(picked.filePaths[0], blocked());
    return { ok: true, folder: real };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof AccessError ? err.message : 'Selected folder cannot be used.',
    };
  }
}

export async function loadGoogleMcpAuth(): Promise<void> {
  const res = await serverApiFetch('/desktop/google-mcp');
  setGoogleMcpAuth(res.ok ? res.data : { enabled: false });
}

async function loadMcpProxy(): Promise<McpProxyConfig | null> {
  const envUrl = process.env.LACONIC_MCP_PROXY_URL;
  const envKey = process.env.LACONIC_MCP_PROXY_KEY;
  if (envUrl && envKey) {
    return parseMcpProxy({
      enabled: true,
      url: envUrl,
      username: process.env.LACONIC_MCP_PROXY_USERNAME || 'lacodex',
      password: envKey,
    });
  }
  const res = await serverApiFetch('/desktop/mcp-proxy');
  return res.ok ? parseMcpProxy(res.data) : null;
}

async function serverApiFetch(
  apiPath: string,
  init: { method?: string; body?: unknown } = {},
  retried = false,
): Promise<{ ok: boolean; status: number; data: unknown }> {
  const server = getServerUrl();
  if (!server) return { ok: false, status: 503, data: { error: { code: 'NO_SERVER', message: 'No server configured' } } };
  const headers: Record<string, string> = { Accept: 'application/json' };
  const auth = await currentAccessToken(server);
  if (auth) headers.Authorization = `Bearer ${auth}`;
  let body: string | undefined;
  if (init.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(init.body);
  }
  const resp = await net.fetch(`${server}/api/v1${apiPath}`, {
    method: init.method ?? 'GET',
    headers,
    body,
    signal: AbortSignal.timeout(20_000),
  });
  let data: unknown = null;
  try {
    data = await resp.json();
  } catch {
    data = null;
  }
  if (!retried && resp.status === 401 && (await renewDesktopSession(server))) {
    return serverApiFetch(apiPath, init, true);
  }
  return { ok: resp.ok, status: resp.status, data };
}

let desktopRefresh: Promise<boolean> | null = null;

async function currentAccessToken(server: string): Promise<string | null> {
  const auth = loadToken();
  if (!auth) return null;
  if (auth.expiresAt - Date.now() / 1000 > 60) return auth.token;
  if (auth.refreshToken && (await renewDesktopSession(server))) return loadToken()?.token ?? null;
  return auth.expiresAt > Date.now() / 1000 ? auth.token : null;
}

function renewDesktopSession(server: string): Promise<boolean> {
  desktopRefresh ??= (async () => {
    const auth = loadToken();
    if (!auth?.refreshToken) return false;
    try {
      const resp = await net.fetch(`${server}/api/v1/auth/sso/refresh`, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: auth.refreshToken }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!resp.ok) return false;
      const data = (await resp.json()) as { access_token?: string; refresh_token?: string; expires_at?: number };
      if (!data.access_token || typeof data.expires_at !== 'number') return false;
      saveToken({
        token: data.access_token,
        expiresAt: data.expires_at,
        refreshToken: data.refresh_token || auth.refreshToken,
      });
      return true;
    } catch {
      return false;
    }
  })().finally(() => {
    desktopRefresh = null;
  });
  return desktopRefresh;
}

export async function ensureRegisteredDevice(): Promise<
  { ok: true; deviceId: string; name: string; platform: string } | { ok: false; error: string }
> {
  const identity = getOrCreateDeviceIdentity();
  const res = await serverApiFetch('/devices', {
    method: 'POST',
    body: {
      name: identity.name,
      platform: identity.platform,
      fingerprint: identity.fingerprint,
      app_version: productVersion(app.getAppPath()),
    },
  });
  if (!res.ok) {
    const errObj = (res.data as { error?: { message?: string } } | null)?.error;
    return { ok: false, error: errObj?.message || 'Could not register this device' };
  }
  const id = String((res.data as { id: string }).id);
  saveDeviceIdForServer(id);
  return { ok: true, deviceId: id, name: identity.name, platform: identity.platform };
}

export function getDeviceSummary(): { deviceId: string | null; name: string; platform: string } {
  const identity = getOrCreateDeviceIdentity();
  return { deviceId: getSavedDeviceId(), name: identity.name, platform: identity.platform };
}

function sendToRenderer(win: BrowserWindow, channel: string, payload: unknown): void {
  if (!win.isDestroyed()) {
    win.webContents.send(channel, payload);
  }
}

function flushEventQueue(session: ActiveLocalSession): Promise<void> {
  // The interval and turn_done can fire together. Keep just one writer so the
  // server assigns sequence numbers in the same order as the live transcript.
  session.flushing ??= drainEventQueue(session).finally(() => {
    session.flushing = undefined;
  });
  return session.flushing;
}

async function drainEventQueue(session: ActiveLocalSession): Promise<void> {
  while (session.uploadQueue.length) {
    const batch = session.uploadQueue.splice(0, 50);
    try {
      const res = await serverApiFetch(`/sessions/${session.sessionId}/events`, {
        method: 'POST',
        body: { events: batch },
      });
      if (res.ok || (res.status < 500 && res.status !== 429)) continue;
    } catch {
      // Retry transport errors on the next timer tick.
    }
    session.uploadQueue = [...batch, ...session.uploadQueue].slice(-300);
    return;
  }
}

function notifyAttention(win: BrowserWindow, toolName: string): void {
  if (win.isDestroyed() || win.isFocused()) return;
  win.flashFrame(true);
  if (!Notification.isSupported()) return;
  const note = new Notification({
    title: 'Approval required for local agent',
    body: `Claude Code wants to run ${toolName} on this computer.`,
  });
  note.on('click', () => {
    win.show();
    win.focus();
  });
  note.show();
}

const localConfigDir = (sessionId: string) =>
  path.join(app.getPath('userData'), 'claude-local-config', sessionId);

const SESSION_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** New local session with the conversation up to one message. The original is only read. */
export async function forkLocalSession(
  sessionId: string,
  eventId: string,
  title: string,
): Promise<{ ok: true; sessionId: string } | { ok: false; error: string }> {
  if (!SESSION_ID.test(sessionId)) return { ok: false, error: 'Unknown session.' };
  const active = sessions.get(sessionId);
  const configDir = localConfigDir(sessionId);
  const sdkSessionId = active?.sdkSessionId ?? loadSdkSessionId(sessionId) ?? latestSdkSessionId(configDir);
  const transcript = sdkSessionId ? findTranscript(configDir, sdkSessionId) : null;
  if (!sdkSessionId || !transcript) {
    return { ok: false, error: "This conversation's memory is not on this computer." };
  }
  // The server copies the history, so it needs the newest messages first.
  if (active) await flushEventQueue(active);
  const res = await serverApiFetch(`/sessions/${sessionId}/fork`, {
    method: 'POST',
    body: { event_id: eventId, title },
  });
  if (!res.ok) {
    const message = (res.data as { error?: { message?: string } } | null)?.error?.message;
    return { ok: false, error: message || 'The server could not fork this session.' };
  }
  const created = res.data as { id: string; fork_point: ForkPoint };
  let error = "Claude's memory of this message is no longer available, so it cannot be forked.";
  try {
    if (SESSION_ID.test(created.id) && forkTranscript(transcript, localConfigDir(created.id), created.fork_point)) {
      saveSdkSessionId(created.id, sdkSessionId);
      return { ok: true, sessionId: created.id };
    }
  } catch (err) {
    error = err instanceof Error ? err.message : 'Could not copy the conversation.';
  }
  // Without its transcript the new session would show messages Claude does not remember.
  await serverApiFetch(`/sessions/${created.id}`, { method: 'DELETE' }).catch(() => undefined);
  return { ok: false, error };
}

export async function startLocalSession(
  window: BrowserWindow,
  params: {
    sessionId: string;
    projectFolder: string;
    model: string;
    permissionMode: LocalPermissionMode;
    allowAcceptEdits: boolean;
    deviceId?: string;
  },
): Promise<{ ok: true } | { ok: false; code?: string; error: string }> {
  // Validate project folder against protected OS/credential paths
  let validatedFolder: string;
  try {
    validatedFolder = checkGrant(params.projectFolder, blocked());
  } catch (err) {
    return { ok: false, error: err instanceof AccessError ? err.message : 'Invalid project folder' };
  }

  const runtimeCheck = checkLocalRuntime();
  if (!runtimeCheck.ok) {
    return { ok: false, code: 'RUNTIME_MISSING', error: runtimeCheck.issues.join(' ') };
  }

  // Reopening the chat must keep the live host. Restarting it emits another init
  // and dumps tool output back into the transcript.
  const existing = sessions.get(params.sessionId);
  if (existing) {
    existing.window = window;
    sendToRenderer(window, 'desktop:local-state', {
      sessionId: params.sessionId,
      state: 'connected',
    });
    return { ok: true };
  }

  // Obtain short-lived opaque device token directly in Main Process (never sent to renderer!)
  let tokenBundle = loadSessionDeviceToken(params.sessionId);
  if (!tokenBundle) {
    const tokRes = await serverApiFetch(`/sessions/${params.sessionId}/device-token`, {
      method: 'POST',
      body: params.deviceId ? { device_id: params.deviceId } : {},
    });
    if (!tokRes.ok) {
      const errObj = (tokRes.data as { error?: { code?: string; message?: string } } | null)?.error;
      return {
        ok: false,
        code: errObj?.code,
        error: errObj?.message || 'Could not obtain a local session device token',
      };
    }
    const d = tokRes.data as { token: string; expires_at: string; llm_base_url: string };
    tokenBundle = { token: d.token, expiresAt: d.expires_at, llmBaseUrl: d.llm_base_url };
    saveSessionDeviceToken(params.sessionId, tokenBundle);
  }

  // Always align the LLM proxy base URL with the configured desktop server URL scheme
  // so SSL-terminating reverse proxies never cause an http->https 302 redirect (POST->GET 405).
  const configuredServer = getServerUrl();
  const effectiveLlmBaseUrl = configuredServer
    ? `${configuredServer.replace(/\/+$/, '')}/api/v1/llm`
    : tokenBundle.llmBaseUrl;

  const permMode = sanitizePermissionMode(params.permissionMode, params.allowAcceptEdits);
  const configDir = localConfigDir(params.sessionId);
  restoreSessionMcpOAuth(params.sessionId);
  const mcpProxy = await loadMcpProxy();
  await loadGoogleMcpAuth();

  const hostEntry = path.join(__dirname, 'agentHost.js');
  const child = utilityProcess.fork(hostEntry, [], {
    serviceName: `laconic-local-agent-${params.sessionId.slice(0, 8)}`,
  });

  const active: ActiveLocalSession = {
    sessionId: params.sessionId,
    projectFolder: validatedFolder,
    model: params.model,
    permissionMode: permMode,
    allowAcceptEdits: params.allowAcceptEdits,
    child,
    activeTurns: 0,
    window,
    pendingApprovals: new Map(),
    pendingMcpAuth: new Map(),
    uploadQueue: [],
    flushTimer: null,
    sdkSessionId: loadSdkSessionId(params.sessionId) ?? latestSdkSessionId(configDir),
  };
  sessions.set(params.sessionId, active);
  if (active.sdkSessionId) saveSdkSessionId(params.sessionId, active.sdkSessionId);

  active.flushTimer = setInterval(() => {
    void flushEventQueue(active);
  }, 1500);

  child.on('message', (raw: unknown) => {
    const msg = raw as HostToMainMessage;
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'ready') {
      sendToRenderer(active.window, 'desktop:local-state', {
        sessionId: params.sessionId,
        state: msg.sdkAvailable ? 'connected' : 'error',
        error: msg.error,
      });
      return;
    }

    if (msg.type === 'sdk_session_id') {
      active.sdkSessionId = msg.sdkSessionId;
      saveSdkSessionId(params.sessionId, msg.sdkSessionId);
      return;
    }

    if (msg.type === 'event') {
      sendToRenderer(active.window, 'desktop:local-event', msg.event);
      if (msg.persist) {
        active.uploadQueue.push({
          client_event_id: msg.event.event_id,
          type: msg.event.type,
          data: msg.event.data,
          created_at: msg.event.created_at,
        });
      }
      return;
    }

    if (msg.type === 'turn_done') {
      active.activeTurns = Math.max(0, active.activeTurns - 1);
      rememberSessionMcpOAuth(active.sessionId);
      void flushEventQueue(active);
      return;
    }

    if (msg.type === 'mcp_auth_open') {
      const url = safeAuthUrl(msg.url);
      if (!url) return;
      void loadMcpProxy().then((proxy) => {
        if (proxy) return openMcpAuthWindow(msg.requestId, url, proxy);
        return shell.openExternal(url);
      });
      return;
    }

    if (msg.type === 'mcp_auth_done') {
      closeMcpAuthWindow(msg.requestId);
      const finish = active.pendingMcpAuth.get(msg.requestId);
      if (finish) {
        active.pendingMcpAuth.delete(msg.requestId);
        if (msg.ok) rememberSessionMcpOAuth(active.sessionId);
        finish(msg.ok ? { ok: true } : { ok: false, error: msg.error || 'Could not finish the sign-in.' });
      }
      return;
    }

    if (msg.type === 'approval_needed') {
      const decision = evaluateLocalTool({
        toolName: msg.toolName,
        toolInput: msg.toolInput,
        projectFolder: active.projectFolder,
        blocked: blocked(),
        permissionMode: active.permissionMode,
        allowAcceptEdits: active.allowAcceptEdits,
      });

      if (decision.action === 'allow') {
        const reply: MainToHostMessage = {
          type: 'approval_result',
          requestId: msg.requestId,
          allow: true,
        };
        child.postMessage(reply);
        return;
      }

      if (decision.action === 'deny') {
        const reply: MainToHostMessage = {
          type: 'approval_result',
          requestId: msg.requestId,
          allow: false,
          message: decision.reason,
        };
        child.postMessage(reply);
        const deniedEv: LocalSessionEvent = {
          event_id: crypto.randomUUID(),
          session_id: active.sessionId,
          sequence: null,
          type: 'permission_resolved',
          data: {
            approval_id: msg.requestId,
            tool_name: msg.toolName,
            status: 'DENIED',
            decided_by: 'local_policy',
            reason: decision.reason,
          },
          created_at: new Date().toISOString(),
        };
        sendToRenderer(active.window, 'desktop:local-event', deniedEv);
        active.uploadQueue.push({
          client_event_id: deniedEv.event_id,
          type: deniedEv.type,
          data: deniedEv.data,
          created_at: deniedEv.created_at,
        });
        return;
      }

      // Ask developer via renderer approval dialog (enforced & tracked in Main Process)
      const approvalId = crypto.randomUUID();
      const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
      const approval: LocalApprovalRequest = {
        approval_id: approvalId,
        session_id: active.sessionId,
        tool_name: msg.toolName,
        tool_use_id: msg.toolUseId,
        tool_input: msg.toolInput,
        risk_level: decision.risk,
        reason: `${decision.reason} (cwd: ${active.projectFolder})`,
        cwd: active.projectFolder,
        expires_at: expiresAt,
      };
      active.pendingApprovals.set(approvalId, { requestId: msg.requestId, approval });

      const reqEv: LocalSessionEvent = {
        event_id: crypto.randomUUID(),
        session_id: active.sessionId,
        sequence: null,
        type: 'permission_request',
        data: approval as unknown as Record<string, unknown>,
        created_at: new Date().toISOString(),
      };
      sendToRenderer(active.window, 'desktop:local-event', reqEv);
      sendToRenderer(active.window, 'desktop:local-event', {
        event_id: crypto.randomUUID(),
        session_id: active.sessionId,
        sequence: null,
        type: 'session_status',
        data: { status: 'WAITING_FOR_APPROVAL', previous: 'RUNNING' },
        created_at: new Date().toISOString(),
      });
      notifyAttention(active.window, msg.toolName);
    }
  });

  child.on('exit', (code) => {
    if (active.flushTimer) clearInterval(active.flushTimer);
    void flushEventQueue(active);
    if (sessions.get(params.sessionId) === active) {
      sessions.delete(params.sessionId);
      sendToRenderer(active.window, 'desktop:local-state', {
        sessionId: params.sessionId,
        state: 'disconnected',
        exitCode: code,
      });
    }
  });

  const initMsg: MainToHostMessage = {
    type: 'init',
    config: {
      sessionId: params.sessionId,
      projectFolder: validatedFolder,
      model: params.model,
      permissionMode: permMode,
      allowAcceptEdits: params.allowAcceptEdits,
      llmBaseUrl: effectiveLlmBaseUrl,
      deviceToken: tokenBundle.token,
      claudeConfigDir: configDir,
      sdkSessionId: active.sdkSessionId,
      mcpProxy,
    },
  };
  child.postMessage(initMsg);
  return { ok: true };
}

export function authorizeLocalMcp(
  sessionId: string,
  serverName: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const active = sessions.get(sessionId);
  if (!active) return Promise.resolve({ ok: false, error: 'Local session host is not running.' });
  if (!/^[A-Za-z0-9_-]{1,32}$/.test(serverName)) {
    return Promise.resolve({ ok: false, error: 'Unknown connection.' });
  }
  if (active.pendingApprovals.size > 0 || active.pendingMcpAuth.size > 0) {
    return Promise.resolve({ ok: false, error: 'Finish the current step, then connect again.' });
  }
  const requestId = crypto.randomUUID();
  return loadGoogleMcpAuth().then(() => new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (!active.pendingMcpAuth.has(requestId)) return;
      active.pendingMcpAuth.delete(requestId);
      resolve({ ok: false, error: 'Sign-in did not finish. Connect again and finish the browser sign-in.' });
    }, 5 * 60 * 1000 + 15_000);
    active.pendingMcpAuth.set(requestId, (result) => {
      clearTimeout(timer);
      resolve(result);
    });
    active.child.postMessage({
      type: 'mcp_auth',
      requestId,
      serverName,
      mcpServers: mcpServersForPrompt(),
    } satisfies MainToHostMessage);
  }));
}

export async function sendLocalPrompt(
  sessionId: string,
  content: string,
  files?: unknown,
): Promise<{ ok: boolean; error?: string }> {
  const active = sessions.get(sessionId);
  if (!active) return { ok: false, error: 'Local session host is not running.' };
  if (active.pendingApprovals.size > 0) {
    return { ok: false, error: 'Resolve pending tool approvals before sending another message.' };
  }
  let attachments;
  try {
    attachments = saveAttachments(active.projectFolder, files);
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Could not save the files.' };
  }
  active.activeTurns++;
  try {
    await loadGoogleMcpAuth();
    active.child.postMessage({
      type: 'prompt',
      content,
      commandId: crypto.randomUUID(),
      attachments,
      mcpServers: mcpServersForPrompt(),
    } satisfies MainToHostMessage);
  } catch (err) {
    active.activeTurns--;
    throw err;
  }
  return { ok: true };
}

export function decideLocalApproval(
  sessionId: string,
  approvalId: string,
  decision: 'approve' | 'deny',
  message?: string,
): { ok: boolean; error?: string } {
  const active = sessions.get(sessionId);
  if (!active) return { ok: false, error: 'Local session host is not running.' };
  const entry = active.pendingApprovals.get(approvalId);
  if (!entry) return { ok: false, error: 'Approval request not found or already resolved.' };
  active.pendingApprovals.delete(approvalId);

  const allow = decision === 'approve';
  active.child.postMessage({
    type: 'approval_result',
    requestId: entry.requestId,
    allow,
    message,
  } satisfies MainToHostMessage);

  const resolvedEv: LocalSessionEvent = {
    event_id: crypto.randomUUID(),
    session_id: active.sessionId,
    sequence: null,
    type: 'permission_resolved',
    data: {
      approval_id: approvalId,
      tool_name: entry.approval.tool_name,
      status: allow ? 'APPROVED' : 'DENIED',
      decided_by: 'developer',
      message: message ?? null,
    },
    created_at: new Date().toISOString(),
  };
  sendToRenderer(active.window, 'desktop:local-event', resolvedEv);
  active.uploadQueue.push({
    client_event_id: resolvedEv.event_id,
    type: resolvedEv.type,
    data: resolvedEv.data,
    created_at: resolvedEv.created_at,
  });
  sendToRenderer(active.window, 'desktop:local-event', {
    event_id: crypto.randomUUID(),
    session_id: active.sessionId,
    sequence: null,
    type: 'session_status',
    data: { status: 'RUNNING', previous: 'WAITING_FOR_APPROVAL' },
    created_at: new Date().toISOString(),
  });
  return { ok: true };
}

export function setLocalPermissionMode(
  sessionId: string,
  mode: LocalPermissionMode,
): { ok: boolean; mode?: LocalPermissionMode } {
  const active = sessions.get(sessionId);
  if (!active) return { ok: false };
  const safe = sanitizePermissionMode(mode, active.allowAcceptEdits);
  active.permissionMode = safe;
  active.child.postMessage({ type: 'set_permission_mode', mode: safe } satisfies MainToHostMessage);
  return { ok: true, mode: safe };
}

/** Used from the next message; a reply in progress finishes on the model it started with. */
export function setLocalModel(sessionId: string, model: string): { ok: boolean } {
  const active = sessions.get(sessionId);
  if (!active || !/^[A-Za-z0-9._-]{1,100}$/.test(model)) return { ok: false };
  active.model = model;
  active.child.postMessage({ type: 'set_model', model } satisfies MainToHostMessage);
  return { ok: true };
}

export function interruptLocalSession(sessionId: string): { ok: boolean } {
  const active = sessions.get(sessionId);
  if (!active) return { ok: false };
  active.child.postMessage({ type: 'interrupt' } satisfies MainToHostMessage);
  return { ok: true };
}

export async function stopLocalSession(sessionId: string, revokeToken = true): Promise<{ ok: boolean }> {
  const active = sessions.get(sessionId);
  if (active) {
    if (active.flushTimer) clearInterval(active.flushTimer);
    await flushEventQueue(active);
    const pid = active.child.pid;
    for (const [, finish] of active.pendingMcpAuth) {
      finish({ ok: false, error: 'Session stopped' });
    }
    active.pendingMcpAuth.clear();
    try {
      active.child.postMessage({ type: 'stop' } satisfies MainToHostMessage);
    } catch {
      // ignore
    }
    killProcessTree(pid);
    sessions.delete(sessionId);
  }
  if (revokeToken) {
    clearSessionDeviceToken(sessionId);
  }
  return { ok: true };
}

export function stopAllLocalSessionsSync(): void {
  for (const [, active] of sessions) {
    if (active.flushTimer) clearInterval(active.flushTimer);
    const pid = active.child.pid;
    try {
      active.child.kill();
    } catch {
      // ignore
    }
    if (pid && process.platform === 'win32') {
      try {
        execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 3000 });
      } catch {
        // ignore
      }
    }
  }
  sessions.clear();
}

export async function getLocalFiles(folder: string, relPath = '') {
  return listLocalTree(folder, relPath, blocked());
}

export async function getLocalFileContent(folder: string, relPath: string) {
  return readLocalFile(folder, relPath, blocked());
}

export async function getLocalImageContent(folder: string, relPath: string) {
  return readLocalImage(folder, relPath, blocked());
}

export async function getLocalChanges(folder: string) {
  return getLocalGitChanges(folder, blocked());
}

export async function getLocalDiff(folder: string, relPath?: string) {
  return getLocalGitDiff(folder, relPath, blocked());
}
