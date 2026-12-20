// What the app remembers between starts: the server address, and the sign-in
// token encrypted by the operating system (DPAPI, Keychain or libsecret).
import { app, safeStorage } from 'electron';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { normalizeServerUrl } from './urls';

export interface SavedToken {
  token: string;
  expiresAt: number;
  refreshToken?: string | null;
}

const file = (name: string) => path.join(app.getPath('userData'), name);

function readJson<T>(name: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(file(name), 'utf8')) as T;
  } catch {
    return null;
  }
}

export function getServerUrl(): string | null {
  const override = process.env.LACONIC_SERVER_URL;
  const saved = override ?? readJson<{ serverUrl?: string }>('config.json')?.serverUrl;
  return saved ? normalizeServerUrl(saved) : null;
}

export function setServerUrl(serverUrl: string): void {
  if (serverUrl !== getServerUrl()) clearToken();
  fs.writeFileSync(file('config.json'), JSON.stringify({ serverUrl }));
}

function canEncrypt(): boolean {
  if (!safeStorage.isEncryptionAvailable()) return false;
  // Without a keyring, Linux "encryption" uses a fixed key: do not keep the token then.
  return process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text';
}

export function saveToken(value: SavedToken): void {
  const server = getServerUrl();
  if (!server || !canEncrypt()) return;
  const data = safeStorage.encryptString(JSON.stringify({ ...value, server }));
  fs.writeFileSync(file('token.bin'), data, { mode: 0o600 });
}

/** The token for the current server only. An expired access token is kept when a refresh token can renew it. */
export function loadToken(): SavedToken | null {
  try {
    const saved = JSON.parse(
      safeStorage.decryptString(fs.readFileSync(file('token.bin'))),
    ) as SavedToken & { server: string };
    if (saved.server !== getServerUrl()) return null;
    const refreshToken = typeof saved.refreshToken === 'string' && saved.refreshToken ? saved.refreshToken : null;
    if (Date.now() / 1000 >= saved.expiresAt && !refreshToken) {
      clearToken();
      return null;
    }
    return { token: saved.token, expiresAt: saved.expiresAt, refreshToken };
  } catch {
    return null;
  }
}

export function clearToken(): void {
  fs.rmSync(file('token.bin'), { force: true });
  clearAllSessionDeviceTokens();
}

export interface LocalDeviceIdentity {
  fingerprint: string;
  name: string;
  platform: string;
  deviceIdByServer: Record<string, string>;
}

export function getOrCreateDeviceIdentity(): LocalDeviceIdentity {
  const saved = readJson<LocalDeviceIdentity>('device.json');
  if (saved?.fingerprint) {
    return {
      fingerprint: saved.fingerprint,
      name: saved.name || os.hostname() || 'Laconic Desktop',
      platform: process.platform,
      deviceIdByServer: saved.deviceIdByServer ?? {},
    };
  }
  const identity: LocalDeviceIdentity = {
    fingerprint: crypto.randomBytes(24).toString('hex'),
    name: os.hostname() || 'Laconic Desktop',
    platform: process.platform,
    deviceIdByServer: {},
  };
  fs.writeFileSync(file('device.json'), JSON.stringify(identity, null, 2), { mode: 0o600 });
  return identity;
}

export function saveDeviceIdForServer(deviceId: string): void {
  const server = getServerUrl();
  if (!server) return;
  const current = getOrCreateDeviceIdentity();
  current.deviceIdByServer[server] = deviceId;
  fs.writeFileSync(file('device.json'), JSON.stringify(current, null, 2), { mode: 0o600 });
}

export function getSavedDeviceId(): string | null {
  const server = getServerUrl();
  if (!server) return null;
  return getOrCreateDeviceIdentity().deviceIdByServer[server] ?? null;
}

interface StoredDeviceToken {
  token: string;
  expiresAt: string;
  llmBaseUrl: string;
  server: string;
}

function deviceTokenDir(): string {
  const dir = file('device-tokens');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

function deviceTokenFile(sessionId: string): string {
  const safe = sessionId.replace(/[^a-zA-Z0-9_-]/g, '');
  return path.join(deviceTokenDir(), `${safe}.bin`);
}

/** Store a short-lived local session device token using OS safeStorage (never exposed to renderer). */
export function saveSessionDeviceToken(
  sessionId: string,
  value: { token: string; expiresAt: string; llmBaseUrl: string },
): void {
  const server = getServerUrl();
  if (!server || !canEncrypt()) return;
  const payload: StoredDeviceToken = { ...value, server };
  fs.writeFileSync(deviceTokenFile(sessionId), safeStorage.encryptString(JSON.stringify(payload)), {
    mode: 0o600,
  });
}

export function loadSessionDeviceToken(
  sessionId: string,
): { token: string; expiresAt: string; llmBaseUrl: string } | null {
  try {
    const raw = safeStorage.decryptString(fs.readFileSync(deviceTokenFile(sessionId)));
    const parsed = JSON.parse(raw) as StoredDeviceToken;
    if (parsed.server !== getServerUrl()) return null;
    if (Date.parse(parsed.expiresAt) <= Date.now() + 30_000) {
      clearSessionDeviceToken(sessionId);
      return null;
    }
    return { token: parsed.token, expiresAt: parsed.expiresAt, llmBaseUrl: parsed.llmBaseUrl };
  } catch {
    return null;
  }
}

export function clearSessionDeviceToken(sessionId: string): void {
  fs.rmSync(deviceTokenFile(sessionId), { force: true });
}

export function clearAllSessionDeviceTokens(): void {
  fs.rmSync(file('device-tokens'), { recursive: true, force: true });
}
