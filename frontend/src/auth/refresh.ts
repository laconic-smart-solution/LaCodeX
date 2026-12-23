import { apiRaw } from '@/api/desktopFetch';
import {
  getAccessToken,
  getRefreshToken,
  getTokenExpiresAt,
  setAccessToken,
} from './tokenStorage';

const REFRESH_PATH = '/api/v1/auth/sso/refresh';
const REFRESH_AHEAD_SECONDS = 60;

let inflight: Promise<boolean> | null = null;

interface RefreshResponse {
  access_token?: string | null;
  refresh_token?: string | null;
  expires_at?: number | null;
}

/** Renew the access token with the stored refresh token. Concurrent callers share one request. */
export function refreshSession(): Promise<boolean> {
  inflight ??= renewSession().finally(() => {
    inflight = null;
  });
  return inflight;
}

async function renewSession(): Promise<boolean> {
  const refreshToken = getRefreshToken();
  if (!refreshToken) return false;
  try {
    const response = await apiRaw(REFRESH_PATH, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: refreshToken }),
    });
    if (!response.ok) return false;
    const body = (await response.json()) as RefreshResponse;
    if (!body.access_token || body.expires_at == null) return false;
    setAccessToken(body.access_token, body.expires_at, body.refresh_token || refreshToken);
    return true;
  } catch {
    return false;
  }
}

/** Return a usable access token, renewing it when it is missing or about to expire. */
export async function ensureFreshAccessToken(): Promise<string | null> {
  const current = getAccessToken();
  const expiresAt = getTokenExpiresAt();
  const freshEnough =
    Boolean(current) && (!expiresAt || expiresAt - Date.now() / 1000 > REFRESH_AHEAD_SECONDS);
  if (freshEnough) return current;
  if (!getRefreshToken()) return current;
  const renewed = await refreshSession();
  return renewed ? getAccessToken() : current;
}
