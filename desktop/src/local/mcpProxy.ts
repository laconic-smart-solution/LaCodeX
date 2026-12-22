/** Company HTTPS tunnel for MCP sign-in. Used only while the desktop app is open. */

export interface McpProxyConfig {
  url: string;
  username: string;
  password: string;
}

export function parseMcpProxy(value: unknown): McpProxyConfig | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as { enabled?: unknown; url?: unknown; username?: unknown; password?: unknown };
  if (raw.enabled === false) return null;
  if (typeof raw.url !== 'string' || typeof raw.username !== 'string' || typeof raw.password !== 'string') return null;
  try {
    const url = new URL(raw.url);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (!url.hostname || !raw.username || !raw.password) return null;
    return { url: url.origin, username: raw.username, password: raw.password };
  } catch {
    return null;
  }
}

export function proxyRules(proxy: McpProxyConfig): string {
  const url = new URL(proxy.url);
  const port = url.port || (url.protocol === 'https:' ? '443' : '80');
  const target = `${url.protocol}//${url.hostname}:${port}`;
  return `http=${target};https=${target}`;
}

export function proxyEnv(proxy: McpProxyConfig, bypassHosts: string[] = []): Record<string, string> {
  const url = new URL(proxy.url);
  url.username = proxy.username;
  url.password = proxy.password;
  const href = url.toString().replace(/\/$/, '');
  const noProxy = ['localhost', '127.0.0.1', '::1', ...bypassHosts.filter(Boolean)].join(',');
  return {
    HTTP_PROXY: href,
    HTTPS_PROXY: href,
    http_proxy: href,
    https_proxy: href,
    NO_PROXY: noProxy,
    no_proxy: noProxy,
  };
}

export function hostFromUrl(value: string): string | null {
  try {
    const host = new URL(value).hostname.trim();
    return host || null;
  } catch {
    return null;
  }
}

export function isMcpAuthNavigation(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:') return Boolean(url.hostname);
    if (url.protocol !== 'http:') return false;
    return url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]';
  } catch {
    return false;
  }
}
