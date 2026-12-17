import { getDesktop } from '@/platform/desktop';

export type AuthMode = 'dev' | 'sso' | 'trusted_header';

const SESSION_TOKEN_KEY = 'laconic_dev_token';
const SESSION_EXPIRES_KEY = 'laconic_dev_token_expires_at';

let memoryToken: string | null = null;
let memoryExpiresAt: number | null = null;
// The desktop bridge is read-only, so remember when its saved token is out of date.
let savedTokenReplaced = false;

export function getAuthMode(): AuthMode {
  const mode = import.meta.env.VITE_AUTH_MODE;
  if (mode === 'trusted_header' || mode === 'sso') return mode;
  return 'dev';
}

/** Dev and authorize-server sessions both send a bearer token. */
export function usesBearerToken(): boolean {
  return getAuthMode() !== 'trusted_header';
}

export function getAccessToken(): string | null {
  if (!usesBearerToken()) return null;

  let token = memoryToken;
  let expiresAt = memoryExpiresAt;

  // The desktop app keeps the sign-in in the operating system's secure store.
  const saved = getDesktop()?.savedToken;
  if (!token && saved && !savedTokenReplaced) {
    token = memoryToken = saved.token;
    expiresAt = memoryExpiresAt = saved.expiresAt;
  }

  if (!token && typeof sessionStorage !== 'undefined') {
    token = sessionStorage.getItem(SESSION_TOKEN_KEY);
    const rawExp = sessionStorage.getItem(SESSION_EXPIRES_KEY);
    expiresAt = rawExp ? Number(rawExp) : null;
    memoryToken = token;
    memoryExpiresAt = expiresAt;
  }

  if (!token) return null;

  if (expiresAt && Date.now() / 1000 >= expiresAt) {
    clearAccessToken();
    return null;
  }

  return token;
}

export function getTokenExpiresAt(): number | null {
  if (memoryExpiresAt) return memoryExpiresAt;
  if (typeof sessionStorage !== 'undefined') {
    const raw = sessionStorage.getItem(SESSION_EXPIRES_KEY);
    return raw ? Number(raw) : null;
  }
  return null;
}

export function setAccessToken(token: string, expiresAt: number): void {
  if (!usesBearerToken()) return;
  memoryToken = token;
  memoryExpiresAt = expiresAt;
  const desktop = getDesktop();
  if (desktop) {
    savedTokenReplaced = true;
    desktop.saveToken(token, expiresAt);
    return;
  }
  if (typeof sessionStorage !== 'undefined') {
    sessionStorage.setItem(SESSION_TOKEN_KEY, token);
    sessionStorage.setItem(SESSION_EXPIRES_KEY, String(expiresAt));
  }
}

export function clearAccessToken(): void {
  memoryToken = null;
  memoryExpiresAt = null;
  const desktop = getDesktop();
  if (desktop) {
    savedTokenReplaced = true;
    desktop.clearToken();
  }
  if (typeof sessionStorage !== 'undefined') {
    sessionStorage.removeItem(SESSION_TOKEN_KEY);
    sessionStorage.removeItem(SESSION_EXPIRES_KEY);
  }
}
