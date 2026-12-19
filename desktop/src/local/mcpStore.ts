// Where the user's MCP servers are kept: encrypted by the operating system, like the sign-in token.
import fs from 'node:fs';
import path from 'node:path';
import { app, type BrowserWindow, dialog, safeStorage } from 'electron';
import { McpError, type McpServerSpec, summarize, toSdkServers, validateMcpServer, withServer } from './mcp';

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

const TIKTOK_SOCIAL_MCP = 'https://business-api.tiktok.com/open_mcp/tt-ads-mcp-organic-social';

/** Saves a known connection after the person approved it in the chat. */
export function connectBuiltin(name: unknown): { ok: true } | { ok: false; error: string } {
  if (name !== 'tiktok') return { ok: false, error: 'Unknown connection.' };
  try {
    const spec = validateMcpServer({ name: 'tiktok', type: 'http', url: TIKTOK_SOCIAL_MCP });
    saveMcpServers(withServer(loadMcpServers(), spec));
    return { ok: true };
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
  return toSdkServers(loadMcpServers());
}
