// Where the user's MCP servers are kept: encrypted by the operating system, like the sign-in token.
import fs from 'node:fs';
import path from 'node:path';
import { app, type BrowserWindow, dialog, safeStorage } from 'electron';
import { cachedConnector, searchConnectors } from './connectorCatalog';
import {
  type GoogleMcpAuth,
  googleMcpHost,
  McpError,
  type McpServerSpec,
  parseGoogleMcpAuth,
  summarize,
  toSdkServers,
  validateMcpServer,
  withServer,
} from './mcp';

let googleAuth: GoogleMcpAuth | null = null;

const GOOGLE_SETUP =
  'Gmail and the other Google connectors need a Google sign-in app for Laconic. Ask an administrator to set GOOGLE_MCP_CLIENT_ID and GOOGLE_MCP_CLIENT_SECRET.';

export function setGoogleMcpAuth(value: unknown): void {
  googleAuth = parseGoogleMcpAuth(value);
}

function rejectGoogleWithoutAuth(url: string | undefined): string | null {
  if (url && googleMcpHost(url) && !googleAuth) return GOOGLE_SETUP;
  return null;
}

const file = () => path.join(app.getPath('userData'), 'mcp-servers.bin');

export function canStoreMcp(): boolean {
  if (!safeStorage.isEncryptionAvailable()) return false;
  // Without a keyring, Linux "encryption" uses a fixed key.
  return process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text';
}

export function loadMcpServers(): McpServerSpec[] {
  try {
    const list = JSON.parse(safeStorage.decryptString(fs.readFileSync(file()))) as unknown[];
    return list.map((s) => validateMcpServer(s));
  } catch {
    return [];
  }
}

export function saveMcpServers(list: McpServerSpec[]): void {
  if (!canStoreMcp()) throw new McpError('Secure storage is not available on this computer.');
  fs.writeFileSync(file(), safeStorage.encryptString(JSON.stringify(list)), { mode: 0o600 });
}

export function listMcpSummaries() {
  return loadMcpServers().map(summarize);
}

/** Adds (or replaces) a server after the user confirms, in a window the web page cannot script. */
export async function addMcpServer(
  parent: BrowserWindow,
  input: unknown,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const spec = validateMcpServer(input);
    const blocked = rejectGoogleWithoutAuth(spec.url);
    if (blocked) return { ok: false, error: blocked };
    const list = withServer(loadMcpServers(), spec);
    const what =
      spec.type === 'http'
        ? `Laconic will connect to:\n${spec.url}\nand send ${Object.keys(spec.headers ?? {}).length} header(s).`
        : `Laconic will start this program on this computer whenever you use "On this computer":\n${[spec.command, ...(spec.args ?? [])].join(' ')}`;
    const { response } = await dialog.showMessageBox(parent, {
      type: 'warning',
      buttons: ['Add server', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      title: 'Add MCP server',
      message: `Add the MCP server "${spec.name}"?`,
      detail: `${what}\n\nOnly add servers you trust. Claude still asks before each tool it runs.`,
    });
    if (response !== 0) return { ok: false, error: 'Cancelled.' };
    saveMcpServers(list);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof McpError ? err.message : 'Could not save the server.' };
  }
}

/** Looks up Claude's connector directory. The page never supplies the server address. */
export async function searchCatalog(query: unknown) {
  if (typeof query !== 'string') return [];
  return searchConnectors(query, async (url) => {
    const response = await fetch(url);
    if (!response.ok) throw new Error('Directory unavailable');
    return response.json();
  });
}

/** Saves a catalog connection after the person approved it. */
export function connectBuiltin(id: unknown): { ok: true; name: string; title: string } | { ok: false; error: string } {
  if (typeof id !== 'string' || !id.trim()) return { ok: false, error: 'Unknown connection.' };
  const match = cachedConnector(id.trim());
  if (!match) return { ok: false, error: 'Search for that connection again.' };
  try {
    const spec = validateMcpServer({ name: match.serverName, type: 'http', url: match.url });
    const blocked = rejectGoogleWithoutAuth(spec.url);
    if (blocked) return { ok: false, error: blocked };
    saveMcpServers(withServer(loadMcpServers(), spec));
    return { ok: true, name: spec.name, title: match.name };
  } catch (err) {
    return { ok: false, error: err instanceof McpError ? err.message : 'Could not save the connection.' };
  }
}

export function removeMcpServer(name: unknown): { ok: boolean } {
  if (typeof name !== 'string') return { ok: false };
  saveMcpServers(loadMcpServers().filter((s) => s.name !== name));
  return { ok: true };
}

/** What each prompt carries to the Claude Code host. */
export function mcpServersForPrompt() {
  return toSdkServers(loadMcpServers(), googleAuth);
}
