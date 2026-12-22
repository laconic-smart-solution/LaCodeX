// Shared MCP sign-in for every "On this computer" session on this computer.
import fs from 'node:fs';
import path from 'node:path';
import { app, safeStorage } from 'electron';
import { mergeOAuthMaps, readOAuthMap, type McpOAuthMap } from './mcpOAuth';

const sharedFile = () => path.join(app.getPath('userData'), 'mcp-oauth.bin');
const sessionsRoot = () => path.join(app.getPath('userData'), 'claude-local-config');
const sessionCredentials = (sessionId: string) =>
  path.join(sessionsRoot(), sessionId.replace(/[^a-zA-Z0-9_-]/g, ''), '.credentials.json');

function canStore(): boolean {
  if (!safeStorage.isEncryptionAvailable()) return false;
  return process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text';
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as unknown;
  } catch {
    return null;
  }
}

function loadShared(): McpOAuthMap {
  try {
    return readOAuthMap(JSON.parse(safeStorage.decryptString(fs.readFileSync(sharedFile()))) as unknown);
  } catch {
    return {};
  }
}

function saveShared(map: McpOAuthMap): void {
  if (!canStore() || Object.keys(map).length === 0) return;
  fs.writeFileSync(sharedFile(), safeStorage.encryptString(JSON.stringify({ mcpOAuth: map })), { mode: 0o600 });
}

function harvestSessionFiles(): McpOAuthMap {
  const root = sessionsRoot();
  if (!fs.existsSync(root)) return {};
  const maps: McpOAuthMap[] = [];
  for (const name of fs.readdirSync(root)) {
    const file = path.join(root, name, '.credentials.json');
    if (fs.existsSync(file)) maps.push(readOAuthMap(readJson(file)));
  }
  return mergeOAuthMaps(...maps);
}

function writeSessionOAuth(sessionId: string, map: McpOAuthMap): void {
  const file = sessionCredentials(sessionId);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const current = readJson(file);
  const base =
    current && typeof current === 'object' && !Array.isArray(current) ? (current as Record<string, unknown>) : {};
  const merged = mergeOAuthMaps(readOAuthMap(base), map);
  fs.writeFileSync(file, JSON.stringify({ ...base, mcpOAuth: merged }), { mode: 0o600 });
}

/** Collects complete sign-ins from earlier sessions and writes them into this session. */
export function restoreSessionMcpOAuth(sessionId: string): void {
  const merged = mergeOAuthMaps(loadShared(), harvestSessionFiles());
  saveShared(merged);
  if (Object.keys(merged).length > 0) writeSessionOAuth(sessionId, merged);
}

/** Saves any refreshed sign-in from this session for the next session and the next app start. */
export function rememberSessionMcpOAuth(sessionId: string): void {
  const file = sessionCredentials(sessionId);
  if (!fs.existsSync(file)) return;
  const merged = mergeOAuthMaps(loadShared(), harvestSessionFiles(), readOAuthMap(readJson(file)));
  saveShared(merged);
}
