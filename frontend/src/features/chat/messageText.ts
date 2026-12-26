import type { SessionEventEnvelope } from '@/realtime/types';

/** Stable id of a message: a live local message gets a new event_id once it is saved on the server. */
export function messageKey(event: SessionEventEnvelope): string {
  const clientId = event.data.client_event_id;
  return typeof clientId === 'string' && clientId ? clientId : event.event_id;
}

const BLOCKS = new Set([
  'P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI', 'PRE', 'BLOCKQUOTE', 'TABLE', 'TR', 'HR',
]);
const SPACED = new Set(['P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'PRE', 'BLOCKQUOTE', 'TABLE']);

/** The text of a rendered message as people read it: no Markdown symbols and no button labels. */
export function readableText(root: Element): string {
  let out = '';
  const breakLine = (count: number) => {
    if (!out) return;
    const have = /\n*$/.exec(out)![0].length;
    out += '\n'.repeat(Math.max(0, count - have));
  };

  const walk = (node: Node, depth: number) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = (node.textContent ?? '').replace(/\s+/g, ' ');
      out += /(^|\s)$/.test(out) ? text.trimStart() : text;
      return;
    }
    if (!(node instanceof Element) || node.hasAttribute('data-copy-skip')) return;
    const tag = node.tagName;
    if (tag === 'BR') {
      out += '\n';
      return;
    }
    if (tag === 'IMG') {
      out += node.getAttribute('alt') ?? '';
      return;
    }
    if (tag === 'INPUT') {
      out += (node as HTMLInputElement).checked ? '☑ ' : '☐ ';
      return;
    }
    const gap = SPACED.has(tag) && !node.closest('li') ? 2 : 1;
    if (BLOCKS.has(tag)) breakLine(gap);
    if (tag === 'PRE') {
      const lines = node.querySelectorAll('[data-code-line]');
      out += lines.length
        ? Array.from(lines, (line) => (line.textContent ?? '').replace(/\n$/, '')).join('\n')
        : (node.textContent ?? '').replace(/\n$/, '');
      breakLine(gap);
      return;
    }
    if (tag === 'LI') {
      const list = node.parentElement;
      const number =
        list?.tagName === 'OL'
          ? Number(list.getAttribute('start') ?? 1) + Array.from(list.children).indexOf(node)
          : null;
      const task = node.querySelector(':scope > input, :scope > p > input');
      out += '  '.repeat(Math.max(0, depth - 1)) + (number !== null ? `${number}. ` : task ? '' : '• ');
      // A loose list wraps its text in <p>, which must stay on the bullet's own line.
      const first = node.firstElementChild;
      for (const child of node.childNodes) {
        if (child === first && first.tagName === 'P') first.childNodes.forEach((c) => walk(c, depth));
        else walk(child, depth);
      }
      breakLine(1);
      return;
    }
    if ((tag === 'TD' || tag === 'TH') && node.previousElementSibling) out += '\t';
    const nested = tag === 'UL' || tag === 'OL' ? depth + 1 : depth;
    node.childNodes.forEach((child) => walk(child, nested));
    if (BLOCKS.has(tag)) breakLine(gap);
  };

  root.childNodes.forEach((child) => walk(child, 0));
  return out.replace(/[ \t]+\n/g, '\n').trim();
}

/** One short line that names a message in the chapter list and as an attached file. */
export function messageLabel(text: string, max = 60): string {
  const line = text
    .replace(/```[\w-]*|[`*#>|]/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  const chars = Array.from(line);
  return chars.length > max ? `${chars.slice(0, max).join('').trimEnd()}…` : line;
}
