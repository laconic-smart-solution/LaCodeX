// Copies a Claude transcript up to one message, for "Fork from here" on a local session.
// The server cuts its own transcripts with the same rules: backend/app/claude/fork.py.
import fs from 'node:fs';
import path from 'node:path';

/** Where to cut, as described by POST /sessions/{id}/fork. */
export interface ForkPoint {
  role: 'user' | 'assistant';
  message_id?: string | null;
  text?: string | null;
  occurrence: number;
  reply_id?: string | null;
}

interface Block {
  type?: string;
  text?: string;
  id?: string;
}

interface Entry {
  type?: string;
  uuid?: string;
  isSidechain?: boolean;
  isMeta?: boolean;
  isCompactSummary?: boolean;
  message?: { id?: string; content?: string | Block[] };
}

const ATTACHMENT_NOTE = 'The user attached these files.';

function blocks(entry: Entry): Block[] {
  const content = entry.message?.content;
  if (typeof content === 'string') return [{ type: 'text', text: content }];
  return Array.isArray(content) ? content : [];
}

/** Text of a prompt the user typed, or null for tool results and Claude Code's own notes. */
function promptText(entry: Entry): string | null {
  if (entry.type !== 'user' || entry.isMeta || entry.isCompactSummary) return null;
  const all = blocks(entry);
  if (all.some((b) => b.type === 'tool_result')) return null;
  return all.filter((b) => b.type === 'text').map((b) => b.text ?? '').join('\n').trim();
}

function isPrompt(text: string, content: string): boolean {
  return text === content || text.startsWith(content ? `${content}\n\n${ATTACHMENT_NOTE}` : ATTACHMENT_NOTE);
}

/** Index of the last line to keep, or -1 when the message is not in this transcript. */
export function findCut(entries: Array<Entry | null>, point: ForkPoint): number {
  const main = entries.flatMap((entry, index) => (entry?.uuid && !entry.isSidechain ? [{ entry, index }] : []));
  if (point.role === 'assistant') {
    if (!point.message_id) return -1;
    // One reply is stored as several entries. Stop at the text, before any tool call after it.
    const texts = main.filter(({ entry }) =>
      entry.type === 'assistant' && entry.message?.id === point.message_id && blocks(entry).some((b) => b.type === 'text'));
    return texts[point.occurrence]?.index ?? -1;
  }
  const prompts = main.flatMap(({ entry, index }) => {
    const text = promptText(entry);
    return text === null ? [] : [{ text, index }];
  });
  const wanted = point.text;
  if (typeof wanted === 'string') {
    return prompts.filter((p) => isPrompt(p.text, wanted))[point.occurrence]?.index ?? -1;
  }
  if (!point.reply_id) return -1;
  const reply = main.find(({ entry }) => entry.type === 'assistant' &&
    (entry.message?.id === point.reply_id || blocks(entry).some((b) => b.id === point.reply_id)));
  if (!reply) return -1;
  return prompts.filter((p) => p.index < reply.index).at(-1)?.index ?? -1;
}

/** The transcript of one Claude session inside a local session's own config folder. */
export function findTranscript(configDir: string, sdkSessionId: string): string | null {
  const projects = path.join(configDir, 'projects');
  if (!fs.existsSync(projects)) return null;
  for (const name of fs.readdirSync(projects)) {
    const file = path.join(projects, name, `${sdkSessionId}.jsonl`);
    if (fs.existsSync(file)) return file;
  }
  return null;
}

/**
 * Writes the cut copy into the new session's config folder. Every local session has its own folder,
 * so the copy keeps the same Claude session id without touching the original.
 */
export function forkTranscript(source: string, targetConfigDir: string, point: ForkPoint): boolean {
  const lines = fs.readFileSync(source, 'utf8').split('\n').filter((line) => line.trim());
  const entries = lines.map((line) => {
    try {
      return JSON.parse(line) as Entry | null;
    } catch {
      return null; // the last line can still be in the middle of a write
    }
  });
  const cut = findCut(entries, point);
  if (cut < 0) return false;
  const kept = lines.slice(0, cut + 1).filter((_, i) => entries[i]);
  const dir = path.join(targetConfigDir, 'projects', path.basename(path.dirname(source)));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, path.basename(source)), `${kept.join('\n')}\n`, { mode: 0o600, flag: 'wx' });
  return true;
}
