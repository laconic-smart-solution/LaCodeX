/** Helpers for Claude's MCP sign-in. The browser URL must be https. */

export function safeAuthUrl(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' || !url.hostname) return null;
    return url.toString();
  } catch {
    return null;
  }
}

export function readAuthUrl(result: unknown): string | null {
  if (!result || typeof result !== 'object') return null;
  return safeAuthUrl((result as { authUrl?: unknown }).authUrl);
}

export function serverStatus(statuses: unknown, name: string): string | null {
  if (!Array.isArray(statuses)) return null;
  for (const row of statuses) {
    if (!row || typeof row !== 'object') continue;
    const item = row as { name?: unknown; status?: unknown };
    if (item.name === name && typeof item.status === 'string') return item.status;
  }
  return null;
}
