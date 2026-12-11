// Claude's access to this computer. The user picks folders here, and every request
// is confirmed in a native dialog that the web page and the server cannot click.
import { app, BrowserWindow, dialog, Notification } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { getServerUrl } from '../store';
import { listFolder, readText, replaceOnce, search, writeText } from './ops';
import { AccessError, blockedFolders, checkGrant, checkPath, isInside, isSensitive, type Rules } from './paths';

export interface PcRequest {
  sessionId: string;
  op: string;
  args: Record<string, unknown>;
  timeoutSeconds: number;
}

export type PcReply = { ok: true; result: string } | { ok: false; error: string };

const grantsFile = () => path.join(app.getPath('userData'), 'folders.json');
const blocked = () => blockedFolders(app.getPath('home'), process.env, [app.getPath('userData')]);

function readGrants(): Record<string, string[]> {
  try {
    return JSON.parse(fs.readFileSync(grantsFile(), 'utf8')) as Record<string, string[]>;
  } catch {
    return {};
  }
}

/** Folders shared with the current server. */
export function listGrants(): string[] {
  return readGrants()[getServerUrl() ?? ''] ?? [];
}

function saveGrants(list: string[]): void {
  fs.writeFileSync(grantsFile(), JSON.stringify({ ...readGrants(), [getServerUrl() ?? '']: list }));
}

export async function addGrant(window: BrowserWindow): Promise<string[]> {
  const picked = await dialog.showOpenDialog(window, {
    title: 'Choose a folder or drive Claude may ask to use',
    buttonLabel: 'Share with Claude',
    properties: ['openDirectory'],
  });
  const folder = picked.filePaths[0];
  if (!picked.canceled && folder) {
    try {
      const real = checkGrant(folder, blocked());
      if (!listGrants().includes(real)) saveGrants([...listGrants(), real]);
    } catch (error) {
      await dialog.showMessageBox(window, { type: 'warning', message: message(error) });
    }
  }
  return listGrants();
}

export function removeGrant(folder: unknown): string[] {
  saveGrants(listGrants().filter((entry) => entry !== folder));
  allowedReads.clear();
  return listGrants();
}

function message(error: unknown): string {
  if (error instanceof AccessError) return error.message;
  const code = (error as NodeJS.ErrnoException | null)?.code;
  if (code === 'ENOENT') return 'No such file or folder';
  if (code === 'EACCES' || code === 'EPERM') return 'The operating system refused access';
  return 'The operation failed';
}

// "Allow reads in this folder": per coding session, forgotten when the app quits.
const allowedReads = new Map<string, Set<string>>();
let queue: Promise<unknown> = Promise.resolve();

function getAttention(window: BrowserWindow): void {
  if (window.isFocused()) return;
  window.flashFrame(true);
  if (!Notification.isSupported()) return;
  const note = new Notification({
    title: 'Claude is waiting for your answer',
    body: 'It wants to use a file on this computer.',
  });
  note.on('click', () => {
    window.show();
    window.focus();
  });
  note.show();
}

function ask(window: BrowserWindow, options: Electron.MessageBoxOptions, deadline: number): Promise<number> {
  // One question at a time, so a click can never answer the wrong one.
  const next = queue.then(async () => {
    const left = deadline - Date.now();
    if (left <= 0) throw new AccessError('The request expired');
    getAttention(window);
    // An unanswered question closes itself, so it cannot hold up the ones behind it.
    const answer = await dialog.showMessageBox(window, { ...options, signal: AbortSignal.timeout(left) });
    return answer.response;
  });
  queue = next.catch(() => 0);
  return next;
}

interface Asker {
  window: BrowserWindow;
  deadline: number;
}

async function approveRead({ window, deadline }: Asker, sessionId: string, action: string, target: string, folder: string) {
  const sensitive = isSensitive(target);
  const folders = allowedReads.get(sessionId) ?? new Set<string>();
  if (!sensitive && [...folders].some((allowed) => isInside(target, allowed))) return;

  const buttons = ['Deny', 'Allow once'];
  if (!sensitive) buttons.push('Allow reads in this folder for this session');
  const answer = await ask(window, {
    type: sensitive ? 'warning' : 'question',
    title: 'Claude wants to read from this computer',
    message: `Claude wants to ${action}`,
    detail: `${target}\n\n${sensitive ? 'This file may hold passwords or keys.\n\n' : ''}What it reads is sent to your server and kept in the session history.${sensitive ? '' : `\n\nFolder: ${folder}`}`,
    buttons,
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  }, deadline);
  if (answer === 0) throw new AccessError('The user denied this');
  if (answer === 2) allowedReads.set(sessionId, folders.add(folder));
}

async function approveWrite({ window, deadline }: Asker, title: string, target: string, preview: string) {
  const answer = await ask(window, {
    type: 'warning',
    title: 'Claude wants to change a file on this computer',
    message: title,
    detail: `${target}\n\n${preview.length > 900 ? `${preview.slice(0, 900)}\n…` : preview}`,
    buttons: ['Deny', 'Allow'],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  }, deadline);
  if (answer !== 1) throw new AccessError('The user denied this');
}

function text(args: Record<string, unknown>, name: string): string {
  const value = args[name];
  if (typeof value !== 'string') throw new AccessError(`"${name}" is required`);
  return value;
}

async function run(window: BrowserWindow, request: PcRequest): Promise<string> {
  const { sessionId, op, args } = request;
  const rules: Rules = { grants: listGrants(), blocked: blocked() };
  if (op === 'list_folders') {
    return rules.grants.join('\n') || 'No folders are shared. Ask the user to add one in the app.';
  }

  const asker: Asker = { window, deadline: Date.now() + request.timeoutSeconds * 1000 };
  const target = checkPath(args.path, rules);
  // After the user answers: still wanted, and still the same place?
  const confirm = () => {
    if (Date.now() > asker.deadline) throw new AccessError('The request expired');
    if (checkPath(args.path, { grants: listGrants(), blocked: rules.blocked }) !== target) {
      throw new AccessError('The path changed while waiting for approval');
    }
  };

  switch (op) {
    case 'list_dir':
      await approveRead(asker, sessionId, 'list this folder', target, target);
      confirm();
      return listFolder(target, rules.blocked);
    case 'read_file':
      await approveRead(asker, sessionId, 'read this file', target, path.dirname(target));
      confirm();
      return readText(target);
    case 'search': {
      const query = text(args, 'query');
      if (query.length < 2 || query.length > 200) throw new AccessError('Search for 2 to 200 characters');
      await approveRead(asker, sessionId, `search this folder for "${query}"`, target, target);
      confirm();
      return search(target, query, rules.blocked);
    }
    case 'write_file': {
      const content = text(args, 'content');
      const verb = fs.existsSync(target) ? 'replace' : 'create';
      await approveWrite(asker, `Claude wants to ${verb} a file (${content.length} characters)`, target, content);
      confirm();
      return writeText(target, content);
    }
    case 'edit_file': {
      const oldText = text(args, 'old_text');
      const newText = text(args, 'new_text');
      // Ask before reading: even "text not found" would say something about the file.
      await approveWrite(asker, 'Claude wants to edit a file', target, `Remove:\n${oldText}\n\nAdd:\n${newText}`);
      confirm();
      return writeText(target, replaceOnce(await readText(target), oldText, newText));
    }
    default:
      throw new AccessError('This app does not support that operation');
  }
}

export async function handlePcRequest(window: BrowserWindow, value: unknown): Promise<PcReply> {
  const request = value as PcRequest | null;
  if (
    typeof request?.sessionId !== 'string' ||
    typeof request.op !== 'string' ||
    typeof request.args !== 'object' ||
    !request.args ||
    typeof request.timeoutSeconds !== 'number'
  ) {
    return { ok: false, error: 'Bad request' };
  }
  try {
    return { ok: true, result: await run(window, request) };
  } catch (error) {
    return { ok: false, error: message(error) };
  }
}
