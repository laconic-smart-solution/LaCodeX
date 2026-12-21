/** Claude connector directory plus the official servers Laconic can offer by name. */

export interface ConnectorMatch {
  id: string;
  name: string;
  serverName: string;
  url: string;
  tier: 'builtin' | 'anthropic' | 'partner' | 'community';
  oneLiner: string;
}

interface BuiltinConnector extends ConnectorMatch {
  aliases: string[];
}

const BUILTIN: BuiltinConnector[] = [
  {
    id: 'tiktok',
    name: 'TikTok',
    serverName: 'tiktok',
    url: 'https://business-api.tiktok.com/open_mcp/tt-ads-mcp-organic-social',
    tier: 'builtin',
    oneLiner: 'TikTok account posts, comments, and stats.',
    aliases: ['tiktok', 'tik tok'],
  },
  {
    id: 'google-sheets',
    name: 'Google Sheets',
    serverName: 'google-sheets',
    url: 'https://sheetsmcp.googleapis.com/mcp/v1',
    tier: 'builtin',
    oneLiner: 'Read and update Google Sheets.',
    aliases: ['google sheet', 'google sheets', 'sheets', 'spreadsheet', 'spreadsheets'],
  },
  {
    id: 'google-drive',
    name: 'Google Drive',
    serverName: 'google-drive',
    url: 'https://drivemcp.googleapis.com/mcp/v1',
    tier: 'builtin',
    oneLiner: 'Find and read files in Google Drive.',
    aliases: ['google drive', 'drive'],
  },
  {
    id: 'gmail',
    name: 'Gmail',
    serverName: 'gmail',
    url: 'https://gmailmcp.googleapis.com/mcp/v1',
    tier: 'builtin',
    oneLiner: 'Search, read, and draft Gmail.',
    aliases: ['gmail', 'google mail'],
  },
  {
    id: 'google-calendar',
    name: 'Google Calendar',
    serverName: 'google-calendar',
    url: 'https://calendarmcp.googleapis.com/mcp/v1',
    tier: 'builtin',
    oneLiner: 'Read and update Google Calendar.',
    aliases: ['google calendar', 'calendar'],
  },
];

const cache = new Map<string, ConnectorMatch>();

export function mcpServerName(slug: string): string {
  let name = slug
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '')
    .slice(0, 32)
    .replace(/[-_]+$/g, '');
  if (!name || name.includes('__')) name = 'connector';
  return name;
}

function httpsUrl(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' || !url.hostname) return null;
    if (url.hostname === 'example-server.modelcontextprotocol.io') return null;
    if (url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

function tierOf(value: unknown): ConnectorMatch['tier'] {
  if (value === 'anthropic' || value === 'partner' || value === 'community') return value;
  return 'community';
}

function tokens(query: string): string[] {
  return query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((part) => part.length >= 2 && !['the', 'and', 'with', 'for', 'my'].includes(part));
}

function score(query: string, match: ConnectorMatch, aliases: string[] = []): number {
  const hay = `${match.name} ${match.serverName} ${match.oneLiner} ${aliases.join(' ')}`.toLowerCase();
  const parts = tokens(query);
  if (parts.length === 0) return 0;
  let points = 0;
  for (const part of parts) {
    if (aliases.some((alias) => alias === query.toLowerCase() || alias.includes(part))) points += 8;
    else if (match.name.toLowerCase().includes(part) || match.serverName.includes(part)) points += 5;
    else if (hay.includes(part)) points += 1;
  }
  if (match.tier === 'builtin') points += 6;
  if (match.tier === 'partner' || match.tier === 'anthropic') points += 2;
  return points;
}

export function builtinMatches(query: string): ConnectorMatch[] {
  const needle = query.trim().toLowerCase();
  return BUILTIN.filter((item) => item.aliases.some((alias) => needle.includes(alias) || alias.includes(needle))).map(
    ({ aliases: _aliases, ...match }) => match,
  );
}

export function parseDirectoryServers(payload: unknown): ConnectorMatch[] {
  if (!payload || typeof payload !== 'object') return [];
  const servers = (payload as { servers?: unknown }).servers;
  if (!Array.isArray(servers)) return [];
  const out: ConnectorMatch[] = [];
  for (const row of servers) {
    if (!row || typeof row !== 'object') continue;
    const item = row as {
      id?: unknown;
      name?: unknown;
      display_name?: unknown;
      slug?: unknown;
      one_liner?: unknown;
      verified_tier?: unknown;
      type?: unknown;
      remote?: { url?: unknown };
    };
    if (item.type && item.type !== 'remote') continue;
    const url = httpsUrl(item.remote?.url);
    const id = typeof item.id === 'string' ? item.id : '';
    const slug = typeof item.slug === 'string' ? item.slug : '';
    const name =
      (typeof item.display_name === 'string' && item.display_name.trim()) ||
      (typeof item.name === 'string' && item.name.trim()) ||
      '';
    if (!url || !id || !slug || !name) continue;
    out.push({
      id,
      name,
      serverName: mcpServerName(slug),
      url,
      tier: tierOf(item.verified_tier),
      oneLiner: typeof item.one_liner === 'string' ? item.one_liner : '',
    });
  }
  return out;
}

export function rankConnectors(query: string, matches: ConnectorMatch[]): ConnectorMatch[] {
  const seen = new Set<string>();
  const needed = tokens(query).length > 1 ? 8 : 5;
  return matches
    .map((match) => ({ match, points: score(query, match, match.tier === 'builtin' ? builtinAliases(match.id) : []) }))
    .filter((row) => row.points >= needed)
    .sort((a, b) => b.points - a.points || a.match.name.localeCompare(b.match.name))
    .map((row) => row.match)
    .filter((match) => {
      const key = match.url;
      if (seen.has(key) || seen.has(match.id)) return false;
      seen.add(key);
      seen.add(match.id);
      return true;
    })
    .slice(0, 8);
}

function builtinAliases(id: string): string[] {
  return BUILTIN.find((item) => item.id === id)?.aliases ?? [];
}

export function rememberConnectors(matches: ConnectorMatch[]): void {
  for (const match of matches) cache.set(match.id, match);
}

export function cachedConnector(id: string): ConnectorMatch | null {
  return cache.get(id) ?? BUILTIN.find((item) => item.id === id) ?? null;
}

export function directorySearchUrl(query: string, tier: string): string {
  const url = new URL('https://api.anthropic.com/api/directory/servers');
  url.searchParams.set('limit', '30');
  url.searchParams.set('q', query);
  url.searchParams.set('verified_tier', tier);
  return url.toString();
}

export async function searchConnectors(
  query: string,
  fetchJson: (url: string) => Promise<unknown>,
): Promise<ConnectorMatch[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];
  const found = [...builtinMatches(trimmed)];
  for (const tier of ['anthropic,partner', 'community']) {
    try {
      found.push(...parseDirectoryServers(await fetchJson(directorySearchUrl(trimmed, tier))));
    } catch {
      // A directory outage still leaves the built-in connectors.
    }
  }
  const ranked = rankConnectors(trimmed, found);
  rememberConnectors(ranked);
  rememberConnectors(builtinMatches(trimmed));
  return ranked;
}
