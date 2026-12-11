// File operations on checked paths, with size limits. No delete and no program execution.
import fs from 'node:fs/promises';
import path from 'node:path';
import { AccessError, isBlocked, isSensitive } from './paths';

export const MAX_READ_BYTES = 200_000;
export const MAX_WRITE_BYTES = 500_000;
const MAX_ENTRIES = 500;
const MAX_MATCHES = 100;
const MAX_SEARCH_FILES = 5_000;
const MAX_SEARCH_MS = 20_000;
const SKIP = new Set(['node_modules', '.git', '.venv', '__pycache__', 'dist', 'build']);

export async function listFolder(folder: string, blocked: string[]): Promise<string> {
  const entries = await fs.readdir(folder, { withFileTypes: true });
  const lines = entries
    .filter((e) => !isBlocked(path.join(folder, e.name), blocked))
    .map((e) => (e.isDirectory() ? `${e.name}${path.sep}` : e.name))
    .sort();
  const more = lines.length > MAX_ENTRIES ? `\n… ${lines.length - MAX_ENTRIES} more` : '';
  return lines.slice(0, MAX_ENTRIES).join('\n') + more || '(empty folder)';
}

export async function readText(file: string): Promise<string> {
  const stat = await fs.stat(file);
  if (!stat.isFile()) throw new AccessError('That is not a file');
  if (stat.size > MAX_READ_BYTES) {
    throw new AccessError(`The file is ${stat.size} bytes; the limit is ${MAX_READ_BYTES}`);
  }
  const data = await fs.readFile(file);
  if (data.includes(0)) throw new AccessError('That is a binary file');
  return data.toString('utf8');
}

/** Matches file names, and text inside files, below a folder. */
export async function search(folder: string, query: string, blocked: string[]): Promise<string> {
  const needle = query.toLowerCase();
  const matches: string[] = [];
  const queue = [folder];
  const started = Date.now();
  let seen = 0;
  const full = () =>
    matches.length >= MAX_MATCHES || seen >= MAX_SEARCH_FILES || Date.now() - started > MAX_SEARCH_MS;

  while (queue.length && !full()) {
    const dir = queue.shift()!;
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (full()) break;
      const file = path.join(dir, entry.name);
      // Links are skipped: they can lead outside the shared folder.
      if (entry.isSymbolicLink() || isBlocked(file, blocked)) continue;
      if (entry.name.toLowerCase().includes(needle)) matches.push(file);
      if (entry.isDirectory()) {
        if (!SKIP.has(entry.name)) queue.push(file);
        continue;
      }
      seen += 1;
      if (!entry.isFile() || isSensitive(file)) continue;
      const text = await readText(file).catch(() => '');
      const at = text.toLowerCase().indexOf(needle);
      if (at < 0) continue;
      const line = text.slice(0, at).split('\n').length;
      matches.push(`${file}:${line}: ${text.split('\n')[line - 1].trim().slice(0, 160)}`);
    }
  }
  const note = full() ? '\n(search stopped at its limit; narrow the folder or the text)' : '';
  return (matches.slice(0, MAX_MATCHES).join('\n') || 'No matches') + note;
}

export async function writeText(file: string, content: string): Promise<string> {
  if (Buffer.byteLength(content) > MAX_WRITE_BYTES) throw new AccessError('The content is too large');
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, content, 'utf8');
  return `Saved ${file}`;
}

/** The text after replacing the one occurrence of `oldText`. */
export function replaceOnce(text: string, oldText: string, newText: string): string {
  const first = text.indexOf(oldText);
  if (!oldText || first < 0) throw new AccessError('The text to replace was not found');
  if (text.indexOf(oldText, first + 1) >= 0) {
    throw new AccessError('The text to replace appears more than once; include more around it');
  }
  return text.slice(0, first) + newText + text.slice(first + oldText.length);
}
