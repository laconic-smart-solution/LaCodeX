import { getDesktop } from '@/platform/desktop';

export type AuthMode = 'dev' | 'sso' | 'trusted_header';

const SESSION_TOKEN_KEY = 'laconic_dev_token';
const SESSION_EXPIRES_KEY = 'laconic_dev_token_expires_at';
const SESSION_REFRESH_KEY = 'laconic_refresh_token';

let memoryToken: string | null = null;
let memoryExpiresAt: number | null = null;
let memoryRefreshToken: string | null = null;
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

function readSavedSession(): void {
  if (memoryToken || memoryRefreshToken) return;

  const saved = getDesktop()?.savedToken;
  if (saved && !savedTokenReplaced) {
    memoryToken = saved.token;
    memoryExpiresAt = saved.expiresAt;
    memoryRefreshToken = saved.refreshToken ?? null;
    return;
  }

  if (typeof sessionStorage === 'undefined') return;
  memoryToken = sessionStorage.getItem(SESSION_TOKEN_KEY);
  const rawExp = sessionStorage.getItem(SESSION_EXPIRES_KEY);
  memoryExpiresAt = rawExp ? Number(rawExp) : null;
  memoryRefreshToken = sessionStorage.getItem(SESSION_REFRESH_KEY);
}

export function getAccessToken(): string | null {
  if (!usesBearerToken()) return null;
  readSavedSession();
  if (!memoryToken) return null;
  if (memoryExpiresAt && Date.now() / 1000 >= memoryExpiresAt) return null;
  return memoryToken;
}

export function getRefreshToken(): string | null {
  if (!usesBearerToken()) return null;
  readSavedSession();
  return memoryRefreshToken;
}

export function hasSession(): boolean {
  return Boolean(getAccessToken() || getRefreshToken());
}

export function getTokenExpiresAt(): number | null {
  if (!usesBearerToken()) return null;
  readSavedSession();
  return memoryExpiresAt;
}

export function setAccessToken(token: string, expiresAt: number, refreshToken?: string | null): void {
  if (!usesBearerToken()) return;
  memoryToken = token;
  memoryExpiresAt = expiresAt;
  if (refreshToken !== undefined) memoryRefreshToken = refreshToken;
  const desktop = getDesktop();
  if (desktop) {
    savedTokenReplaced = true;
    desktop.saveToken(token, expiresAt, memoryRefreshToken);
    return;
  }
  if (typeof sessionStorage !== 'undefined') {
    sessionStorage.setItem(SESSION_TOKEN_KEY, token);
    sessionStorage.setItem(SESSION_EXPIRES_KEY, String(expiresAt));
    if (memoryRefreshToken) sessionStorage.setItem(SESSION_REFRESH_KEY, memoryRefreshToken);
    else sessionStorage.removeItem(SESSION_REFRESH_KEY);
  }
}

export function clearAccessToken(): void {
  memoryToken = null;
  memoryExpiresAt = null;
  memoryRefreshToken = null;
  const desktop = getDesktop();
  if (desktop) {
    savedTokenReplaced = true;
    desktop.clearToken();
  }
  if (typeof sessionStorage !== 'undefined') {
    sessionStorage.removeItem(SESSION_TOKEN_KEY);
    sessionStorage.removeItem(SESSION_EXPIRES_KEY);
    sessionStorage.removeItem(SESSION_REFRESH_KEY);
  }
}
