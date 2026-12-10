export type AuthMode = 'dev' | 'trusted_header';

const SESSION_TOKEN_KEY = 'laconic_dev_token';
const SESSION_EXPIRES_KEY = 'laconic_dev_token_expires_at';

let memoryToken: string | null = null;
let memoryExpiresAt: number | null = null;

export function getAuthMode(): AuthMode {
  return import.meta.env.VITE_AUTH_MODE === 'trusted_header' ? 'trusted_header' : 'dev';
}

export function getAccessToken(): string | null {
  if (getAuthMode() !== 'dev') return null;

  let token = memoryToken;
  let expiresAt = memoryExpiresAt;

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
  if (getAuthMode() !== 'dev') return;
  memoryToken = token;
  memoryExpiresAt = expiresAt;
  if (typeof sessionStorage !== 'undefined') {
    sessionStorage.setItem(SESSION_TOKEN_KEY, token);
    sessionStorage.setItem(SESSION_EXPIRES_KEY, String(expiresAt));
  }
}

export function clearAccessToken(): void {
  memoryToken = null;
  memoryExpiresAt = null;
  if (typeof sessionStorage !== 'undefined') {
    sessionStorage.removeItem(SESSION_TOKEN_KEY);
    sessionStorage.removeItem(SESSION_EXPIRES_KEY);
  }
}
