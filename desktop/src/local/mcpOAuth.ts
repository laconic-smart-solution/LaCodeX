// MCP sign-in is stored by Claude inside each local session folder. A new session,
// or a session started after an upgrade, can keep only a partial record and then
// treat a saved connection as signed out. These helpers keep the complete record.

export interface McpOAuthRecord {
  serverName?: string;
  serverUrl?: string;
  accessToken?: string;
  refreshToken?: string;
  expiresAt?: number;
  [key: string]: unknown;
}

export type McpOAuthMap = Record<string, McpOAuthRecord>;

export function oauthScore(value: unknown): number {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 0;
  const record = value as McpOAuthRecord;
  let score = 0;
  if (typeof record.accessToken === 'string' && record.accessToken) score += 1;
  if (typeof record.expiresAt === 'number' && Number.isFinite(record.expiresAt)) score += 2;
  if (typeof record.refreshToken === 'string' && record.refreshToken) score += 4;
  return score;
}

export function readOAuthMap(value: unknown): McpOAuthMap {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const source = (value as { mcpOAuth?: unknown }).mcpOAuth ?? value;
  if (!source || typeof source !== 'object' || Array.isArray(source)) return {};
  const out: McpOAuthMap = {};
  for (const [key, record] of Object.entries(source as Record<string, unknown>)) {
    if (oauthScore(record) > 0) out[key] = record as McpOAuthRecord;
  }
  return out;
}

/** Keeps the more complete sign-in for each server. */
export function mergeOAuthMaps(...maps: McpOAuthMap[]): McpOAuthMap {
  const out: McpOAuthMap = {};
  for (const map of maps) {
    for (const [key, record] of Object.entries(map)) {
      const current = out[key];
      if (!current || oauthScore(record) > oauthScore(current)) out[key] = record;
      else if (oauthScore(record) === oauthScore(current)) {
        const nextExpiry = typeof record.expiresAt === 'number' ? record.expiresAt : 0;
        const currentExpiry = typeof current.expiresAt === 'number' ? current.expiresAt : 0;
        if (nextExpiry > currentExpiry) out[key] = record;
      }
    }
  }
  return out;
}
