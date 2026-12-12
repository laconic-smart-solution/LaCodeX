// Saves files the user attached to a local session inside that session's folder,
// where Claude Code opens them with its Read tool.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isInside } from '../pc/paths';
import type { MessageAttachment } from './types';

const MAX_FILES = 10;
const MAX_BYTES = 20 * 1024 * 1024;

function safeName(name: string): string {
  const cleaned = path
    .basename(name.replace(/\\/g, '/'))
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/^\.+/, '')
    .replace(/[. ]+$/, '')
    .slice(-100);
  if (!cleaned) return 'file';
  return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(cleaned) ? `_${cleaned}` : cleaned;
}

/** Writes the files under `<folder>/.laconic/attachments`. Throws with a user-facing message. */
export function saveAttachments(folder: string, files: unknown): MessageAttachment[] {
  if (files === undefined) return [];
  if (!Array.isArray(files) || files.length > MAX_FILES) throw new Error(`Attach up to ${MAX_FILES} files.`);
  const incoming = files.map((f: { name?: unknown; data?: unknown }) => {
    if (typeof f?.name !== 'string' || !(f.data instanceof ArrayBuffer || ArrayBuffer.isView(f.data))) {
      throw new Error('Invalid attachment.');
    }
    if (f.data.byteLength > MAX_BYTES) throw new Error('Each file can be 20 MB at most.');
    const data = f.data instanceof ArrayBuffer
      ? Buffer.from(f.data)
      : Buffer.from(f.data.buffer, f.data.byteOffset, f.data.byteLength);
    return { name: safeName(f.name), data };
  });
  if (incoming.length === 0) return [];

  const root = fs.realpathSync(folder);
  const base = path.join(root, '.laconic');
  // A link in the project must not redirect the write outside the folder.
  for (const dir of [base, path.join(base, 'attachments')]) {
    fs.mkdirSync(dir, { recursive: true });
    if (!isInside(fs.realpathSync(dir), root)) throw new Error('The .laconic folder points outside this project.');
  }
  const ignore = path.join(base, '.gitignore');
  if (!fs.existsSync(ignore)) fs.writeFileSync(ignore, '*\n', { flag: 'wx' });

  return incoming.map(({ name, data }) => {
    const id = crypto.randomUUID();
    const dir = path.join(base, 'attachments', id);
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, name), data, { flag: 'wx' });
    return { path: `.laconic/attachments/${id}/${name}`, name, size: data.length };
  });
}

/** The prompt Claude receives: the user's text plus where the attached files are. */
export function promptWithAttachments(content: string, attachments: MessageAttachment[]): string {
  if (attachments.length === 0) return content;
  const listed = attachments.map((a) => `- ${a.path} (${a.size} bytes)`).join('\n');
  const note =
    'The user attached these files. They are saved in the project folder; ' +
    `open them with the Read tool before answering:\n${listed}`;
  return content.trim() ? `${content}\n\n${note}` : note;
}
