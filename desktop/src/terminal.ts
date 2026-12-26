// The Terminal panel of a chat on this computer: one real shell per chat and window.
import type { WebContents } from 'electron';
import { statSync } from 'node:fs';
import path from 'node:path';
import type { IPty } from 'node-pty';

const MAX_REPLAY = 200_000;
const MAX_INPUT = 1_000_000;

interface Shell {
  pty: IPty;
  owner: WebContents;
  sessionId: string;
  /** Latest output, shown again when the person comes back to this chat. */
  replay: string;
  /** Characters sent so far, so the page can tell which output the replay already has. */
  total: number;
}

const shells = new Map<string, Shell>();
const watched = new WeakSet<WebContents>();

const keyOf = (owner: WebContents, sessionId: string) => `${owner.id}:${sessionId}`;

export function cleanSize(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(500, Math.max(2, Math.floor(value))) : fallback;
}

export function shellCommand(
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
): { file: string; args: string[] } {
  if (platform === 'win32') {
    const root = env.SystemRoot || 'C:\\Windows';
    return {
      file: path.win32.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      args: ['-NoLogo'],
    };
  }
  return { file: env.SHELL || (platform === 'darwin' ? '/bin/zsh' : '/bin/bash'), args: ['-l'] };
}

/** The person's own environment, without the settings that belong to this app. */
export function shellEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  const clean: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) {
    if (value !== undefined && !/^(ELECTRON_|LACONIC_|NODE_OPTIONS$)/i.test(name)) clean[name] = value;
  }
  return { ...clean, TERM_PROGRAM: 'V-Ai', COLORTERM: 'truecolor' };
}

export function openTerminal(
  owner: WebContents,
  sessionId: string,
  folder: string,
  cols: unknown,
  rows: unknown,
): { ok: true; replay: string; total: number } | { ok: false; error: string } {
  const key = keyOf(owner, sessionId);
  const size = { cols: cleanSize(cols, 80), rows: cleanSize(rows, 24) };
  const open = shells.get(key);
  if (open) {
    open.pty.resize(size.cols, size.rows);
    return { ok: true, replay: open.replay, total: open.total };
  }
  try {
    if (!path.isAbsolute(folder) || !statSync(folder).isDirectory()) throw new Error();
  } catch {
    return { ok: false, error: 'This folder is no longer on this computer.' };
  }
  let pty: IPty;
  try {
    // Loaded here so a missing native part breaks only this panel, not the whole app.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { spawn } = require('node-pty') as typeof import('node-pty');
    const { file, args } = shellCommand(process.platform, process.env);
    pty = spawn(file, args, {
      name: 'xterm-256color',
      cwd: folder,
      env: shellEnv(process.env),
      ...size,
      // Without the bundled DLL, closing a shell starts a helper through this app's own
      // program, and the installed app would open a second copy of itself.
      useConptyDll: true,
    });
  } catch (err) {
    return { ok: false, error: `The terminal could not start: ${err instanceof Error ? err.message : String(err)}` };
  }
  const shell: Shell = { pty, owner, sessionId, replay: '', total: 0 };
  shells.set(key, shell);
  const send = (channel: string, payload: unknown) => {
    if (!owner.isDestroyed()) owner.send(channel, payload);
  };
  pty.onData((data) => {
    if (shells.get(key) !== shell) return;
    const from = shell.total;
    shell.total += data.length;
    shell.replay = (shell.replay + data).slice(-MAX_REPLAY);
    send('desktop:terminal-data', { sessionId, data, from });
  });
  pty.onExit(({ exitCode }) => {
    if (shells.get(key) !== shell) return;
    shells.delete(key);
    send('desktop:terminal-exit', { sessionId, exitCode });
  });
  if (!watched.has(owner)) {
    watched.add(owner);
    owner.once('destroyed', () => closeTerminals((s) => s.owner === owner));
  }
  return { ok: true, replay: '', total: 0 };
}

export function writeTerminal(owner: WebContents, sessionId: string, data: unknown): void {
  if (typeof data !== 'string' || data.length > MAX_INPUT) return;
  shells.get(keyOf(owner, sessionId))?.pty.write(data);
}

export function resizeTerminal(owner: WebContents, sessionId: string, cols: unknown, rows: unknown): void {
  shells.get(keyOf(owner, sessionId))?.pty.resize(cleanSize(cols, 80), cleanSize(rows, 24));
}

export function closeTerminal(owner: WebContents, sessionId: string): void {
  const key = keyOf(owner, sessionId);
  closeTerminals((_shell, k) => k === key);
}

export function closeTerminals(match: (shell: Shell, key: string) => boolean = () => true): void {
  for (const [key, shell] of [...shells]) {
    if (!match(shell, key)) continue;
    shells.delete(key);
    try {
      shell.pty.kill();
    } catch {
      // It already ended.
    }
  }
}
