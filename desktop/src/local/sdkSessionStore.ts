// Claude only remembers a local chat when the same SDK session is resumed.
import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';

const file = () => path.join(app.getPath('userData'), 'local-sdk-sessions.json');

function readAll(): Record<string, string> {
  try {
    const parsed = JSON.parse(fs.readFileSync(file(), 'utf8')) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === 'string' && value.trim()) out[key] = value;
    }
    return out;
  } catch {
    return {};
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function newestJsonl(dir: string, best: { id: string; mtime: number } | null): { id: string; mtime: number } | null {
  if (!fs.existsSync(dir)) return best;
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    const stat = fs.statSync(full);
    if (stat.isDirectory()) {
      best = newestJsonl(full, best);
      continue;
    }
    if (!name.endsWith('.jsonl')) continue;
    const id = name.slice(0, -'.jsonl'.length);
    if (!UUID.test(id)) continue;
    if (!best || stat.mtimeMs > best.mtime) best = { id, mtime: stat.mtimeMs };
  }
  return best;
}

/** The newest Claude transcript already saved for this local session. */
export function latestSdkSessionId(configDir: string): string | null {
  return newestJsonl(path.join(configDir, 'projects'), null)?.id ?? null;
}

export function loadSdkSessionId(sessionId: string): string | null {
  return readAll()[sessionId] ?? null;
}

export function saveSdkSessionId(sessionId: string, sdkSessionId: string): void {
  if (!sessionId || !sdkSessionId) return;
  const all = readAll();
  all[sessionId] = sdkSessionId;
  fs.writeFileSync(file(), JSON.stringify(all), { mode: 0o600 });
}
