// MCP servers the user adds for "On this computer" sessions. Electron-free so it can be unit-tested:
// validation, the shape given to Claude Code, and the redacted summary shown in the UI.

export const MAX_MCP_SERVERS = 30;
const MAX_ARGS = 50;
const MAX_ENTRIES = 30;

export interface McpServerSpec {
  name: string;
  type: 'stdio' | 'http';
  command?: string;
  args?: string[];
  url?: string;
  /** Environment variables (stdio) or HTTP headers (http); the values are secrets. */
  env?: Record<string, string>;
  headers?: Record<string, string>;
}

/** Pre-registered Google OAuth client. Google MCP servers reject dynamic client registration. */
export interface GoogleMcpAuth {
  clientId: string;
  clientSecret: string;
  callbackPort: number;
}

const GOOGLE_MCP_SCOPES: Record<string, string> = {
  'gmailmcp.googleapis.com':
    'https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.compose https://www.googleapis.com/auth/gmail.modify https://www.googleapis.com/auth/gmail.settings.basic',
  'drivemcp.googleapis.com':
    'https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/drive.file',
  'docsmcp.googleapis.com':
    'https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/documents.readonly https://www.googleapis.com/auth/documents',
  'sheetsmcp.googleapis.com':
    'https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/spreadsheets.readonly https://www.googleapis.com/auth/spreadsheets',
  'slidesmcp.googleapis.com':
    'https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/presentations.readonly https://www.googleapis.com/auth/presentations',
  'calendarmcp.googleapis.com':
    'https://www.googleapis.com/auth/calendar.calendarlist.readonly https://www.googleapis.com/auth/calendar.events.freebusy https://www.googleapis.com/auth/calendar.events.readonly https://www.googleapis.com/auth/calendar.events',
};

export function googleMcpHost(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host in GOOGLE_MCP_SCOPES || /^[a-z0-9-]+mcp\.googleapis\.com$/.test(host) ? host : null;
  } catch {
    return null;
  }
}

export function parseGoogleMcpAuth(value: unknown): GoogleMcpAuth | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  if (raw.enabled !== true) return null;
  if (typeof raw.client_id !== 'string' || !raw.client_id.trim() || raw.client_id.length > 300) return null;
  if (typeof raw.client_secret !== 'string' || !raw.client_secret || raw.client_secret.length > 300) return null;
  const port = raw.callback_port;
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 1024 || port > 65535) return null;
  return { clientId: raw.client_id.trim(), clientSecret: raw.client_secret, callbackPort: port };
}

function googleOAuth(url: string, auth: GoogleMcpAuth): Record<string, unknown> {
  const host = googleMcpHost(url);
  const scopes = host ? GOOGLE_MCP_SCOPES[host] : undefined;
  return {
    clientId: auth.clientId,
    clientSecret: auth.clientSecret,
    callbackPort: auth.callbackPort,
    callbackHost: 'localhost',
    appendOfflineAccess: true,
    ...(scopes ? { scopes } : {}),
  };
}

export interface McpServerSummary {
  name: string;
  type: 'stdio' | 'http';
  command?: string;
  args?: string[];
  url?: string;
  envKeys: string[];
  headerKeys: string[];
}

export class McpError extends Error {}

const NAME = /^[A-Za-z0-9_-]{1,32}$/;
const ENV_KEY = /^[A-Za-z_][A-Za-z0-9_]{0,99}$/;
const HEADER_KEY = /^[A-Za-z0-9-]{1,100}$/;

const text = (value: unknown, label: string, max: number): string => {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\r\n\0]/.test(value)) {
    throw new McpError(`${label} is missing or not valid.`);
  }
  return value.trim();
};

function pairs(value: unknown, label: string, key: RegExp): Record<string, string> | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'object' || Array.isArray(value)) throw new McpError(`${label} must be a list of name and value.`);
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length > MAX_ENTRIES) throw new McpError(`${label}: up to ${MAX_ENTRIES} entries.`);
  const out: Record<string, string> = {};
  for (const [k, v] of entries) {
    if (!key.test(k)) throw new McpError(`${label}: "${k}" is not a valid name.`);
    if (typeof v !== 'string' || v.length > 4000 || /[\r\n\0]/.test(v)) throw new McpError(`${label}: the value for "${k}" is not valid.`);
    out[k] = v;
  }
  return Object.keys(out).length ? out : undefined;
}

/** Checks one server typed in by the user and returns a clean copy. Throws McpError. */
export function validateMcpServer(input: unknown): McpServerSpec {
  if (!input || typeof input !== 'object') throw new McpError('Bad request.');
  const raw = input as Record<string, unknown>;
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (!NAME.test(name) || name.includes('__')) {
    throw new McpError('Name: 1 to 32 letters, numbers, "_" or "-" (no double underscore).');
  }
  if (raw.type === 'http') {
    let url: URL;
    try {
      url = new URL(text(raw.url, 'URL', 2000));
    } catch (err) {
      throw err instanceof McpError ? err : new McpError('URL is not valid.');
    }
    if (url.protocol !== 'https:' || !url.hostname) throw new McpError('Only https:// addresses are allowed.');
    if (url.username || url.password) throw new McpError('Put credentials in a header, not in the address.');
    return { name, type: 'http', url: url.toString(), headers: pairs(raw.headers, 'Headers', HEADER_KEY) };
  }
  if (raw.type !== 'stdio') throw new McpError('Choose a local command or an https address.');
  const args = raw.args === undefined ? [] : raw.args;
  if (!Array.isArray(args) || args.length > MAX_ARGS) throw new McpError(`Arguments: up to ${MAX_ARGS}.`);
  return {
    name,
    type: 'stdio',
    command: text(raw.command, 'Command', 500),
    args: args.map((a) => text(a, 'Argument', 2000)),
    env: pairs(raw.env, 'Environment variables', ENV_KEY),
  };
}

/** The list after adding `spec`; a server with the same name is replaced. */
export function withServer(list: McpServerSpec[], spec: McpServerSpec): McpServerSpec[] {
  const rest = list.filter((s) => s.name !== spec.name);
  if (rest.length >= MAX_MCP_SERVERS) throw new McpError(`You can add up to ${MAX_MCP_SERVERS} servers.`);
  return [...rest, spec];
}

// Claude Code passes its own environment to the programs it starts. Blank these so a
// third-party server never receives this session's device token or settings folder.
const WITHHELD = ['ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL', 'CLAUDE_CONFIG_DIR'];

/** The `mcpServers` entry for the Claude Agent SDK. */
export function toSdkConfig(spec: McpServerSpec, google?: GoogleMcpAuth | null): Record<string, unknown> {
  if (spec.type === 'http') {
    const oauth = google && spec.url && googleMcpHost(spec.url) ? googleOAuth(spec.url, google) : undefined;
    return {
      type: 'http',
      url: spec.url,
      ...(spec.headers ? { headers: spec.headers } : {}),
      ...(oauth ? { oauth } : {}),
    };
  }
  const env: Record<string, string> = Object.fromEntries(WITHHELD.map((k) => [k, '']));
  Object.assign(env, spec.env ?? {});
  return { type: 'stdio', command: spec.command, args: spec.args ?? [], env };
}

export function toSdkServers(
  list: McpServerSpec[],
  google?: GoogleMcpAuth | null,
): Record<string, Record<string, unknown>> {
  return Object.fromEntries(list.map((s) => [s.name, toSdkConfig(s, google)]));
}

/** What the UI may see: never the secret values. */
export function summarize(spec: McpServerSpec): McpServerSummary {
  return {
    name: spec.name,
    type: spec.type,
    command: spec.command,
    args: spec.args,
    url: spec.url,
    envKeys: Object.keys(spec.env ?? {}),
    headerKeys: Object.keys(spec.headers ?? {}),
  };
}
