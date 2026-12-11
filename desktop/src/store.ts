// What the app remembers between starts: the server address, and the sign-in
// token encrypted by the operating system (DPAPI, Keychain or libsecret).
import { app, safeStorage } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { normalizeServerUrl } from './urls';

export interface SavedToken {
  token: string;
  expiresAt: number;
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

/** The token for the current server only; expired or unreadable ones are dropped. */
export function loadToken(): SavedToken | null {
  try {
    const saved = JSON.parse(
      safeStorage.decryptString(fs.readFileSync(file('token.bin'))),
    ) as SavedToken & { server: string };
    if (saved.server !== getServerUrl()) return null;
    if (Date.now() / 1000 >= saved.expiresAt) {
      clearToken();
      return null;
    }
    return { token: saved.token, expiresAt: saved.expiresAt };
  } catch {
    return null;
  }
}

export function clearToken(): void {
  fs.rmSync(file('token.bin'), { force: true });
}
