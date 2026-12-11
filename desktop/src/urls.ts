// Pure URL rules, kept free of Electron so they can be unit-tested.
import path from 'node:path';

export const APP_SCHEME = 'app';
export const APP_HOST = 'laconic';
export const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;
export const SETUP_PATH = '/__setup';

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Cleans what the user typed into a server base URL, or returns null if it is not usable. */
export function normalizeServerUrl(input: string): string | null {
  const text = input.trim();
  if (!text) return null;
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username || url.password) return null;
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
}

/** True when passwords and tokens would cross the network unencrypted. */
export function isPlainTextRemote(server: string): boolean {
  const url = new URL(server);
  return url.protocol === 'http:' && !LOOPBACK.has(url.hostname);
}

export function isAppUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === `${APP_SCHEME}:` && url.host === APP_HOST;
  } catch {
    return false;
  }
}

export function isApiPath(pathname: string): boolean {
  return pathname === '/api' || pathname.startsWith('/api/');
}

/** Where a bundled web file lives, or null when the path would leave the web folder. */
export function resolveWebFile(webDir: string, pathname: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;
  const root = path.resolve(webDir);
  const file = path.resolve(root, `.${path.posix.normalize(`/${decoded.replace(/\\/g, '/')}`)}`);
  return file === root || file.startsWith(root + path.sep) ? file : null;
}

const UUID = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
const DEEP_LINK = new RegExp(`^laconic://(session|projects)/(${UUID})/?$`);

export interface DeepLink {
  kind: 'session' | 'projects';
  id: string;
}

/** Only `laconic://session/<id>` and `laconic://projects/<id>` are accepted. */
export function parseDeepLink(value: string): DeepLink | null {
  const match = DEEP_LINK.exec(value);
  return match ? { kind: match[1] as DeepLink['kind'], id: match[2] } : null;
}
