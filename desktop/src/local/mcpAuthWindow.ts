import { app, BrowserWindow, session } from 'electron';
import { isMcpAuthNavigation, type McpProxyConfig } from './mcpProxy';

const windows = new Map<string, BrowserWindow>();
let proxyLogin: McpProxyConfig | null = null;
let loginHooked = false;

function hookProxyLogin(): void {
  if (loginHooked) return;
  loginHooked = true;
  app.on('login', (event, _contents, _request, authInfo, callback) => {
    if (!authInfo.isProxy || !proxyLogin) return;
    event.preventDefault();
    callback(proxyLogin.username, proxyLogin.password);
  });
}

export async function openMcpAuthWindow(requestId: string, url: string, proxy: McpProxyConfig | null): Promise<void> {
  closeMcpAuthWindow(requestId);
  const partition = `mcp-auth-${requestId}`;
  const ses = session.fromPartition(partition);
  if (proxy) {
    const address = new URL(proxy.url);
    proxyLogin = proxy;
    hookProxyLogin();
    await ses.setProxy({
      mode: 'fixed_servers',
      proxyRules: `http=${address.host};https=${address.host}`,
      proxyBypassRules: 'localhost;127.0.0.1;[::1]',
    });
  } else {
    await ses.setProxy({ mode: 'direct' });
  }

  const win = new BrowserWindow({
    width: 520,
    height: 760,
    autoHideMenuBar: true,
    webPreferences: {
      session: ses,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  windows.set(requestId, win);
  win.on('closed', () => {
    if (windows.get(requestId) === win) windows.delete(requestId);
  });
  win.webContents.setWindowOpenHandler(({ url: next }) => {
    if (isMcpAuthNavigation(next)) void win.loadURL(next);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, next) => {
    if (!isMcpAuthNavigation(next)) event.preventDefault();
  });
  await win.loadURL(url);
}

export function closeMcpAuthWindow(requestId: string): void {
  const win = windows.get(requestId);
  windows.delete(requestId);
  if (win && !win.isDestroyed()) win.close();
}
