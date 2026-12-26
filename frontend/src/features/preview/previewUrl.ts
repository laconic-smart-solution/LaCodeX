/** Classify a chat href so a click can open a page or a file in the right panel. */

const PROTOCOL = /^[a-z][a-z0-9+.-]*:/i;
const WINDOWS_PATH = /^[a-zA-Z]:[\\/]/;

export function isHttpUrl(value: string): boolean {
  return /^https?:\/\//i.test(value.trim());
}

export function safeHttpUrl(value: string): string | null {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

/** What someone typed in the address bar: an address, a local server, or words to search for. */
export function addressToUrl(value: string): string | null {
  const text = value.trim();
  if (!text) return null;
  if (isHttpUrl(text)) return safeHttpUrl(text);
  const isAddress = /^[^\s/?#@]+$/.test(text.split(/[/?#]/)[0] ?? '') && !/\s/.test(text);
  if (isAddress && /^(localhost|\d{1,3}(\.\d{1,3}){3}|\[[\da-f:]+\])(:\d+)?([/?#]|$)/i.test(text)) {
    return safeHttpUrl(`http://${text}`);
  }
  if (isAddress && /^[^/?#:]+\.[a-z]{2,}(:\d+)?([/?#]|$)/i.test(text)) return safeHttpUrl(`https://${text}`);
  return `https://www.google.com/search?q=${encodeURIComponent(text)}`;
}

/** A workspace path from a markdown href, or null when the href is not a file. */
export function filePathFromHref(href: string): string | null {
  const raw = href.trim();
  if (!raw || raw.startsWith('#') || isHttpUrl(raw)) return null;
  if (PROTOCOL.test(raw) && !WINDOWS_PATH.test(raw) && !raw.toLowerCase().startsWith('file:')) {
    return null;
  }
  let path = raw;
  if (path.toLowerCase().startsWith('file:')) {
    try {
      path = decodeURIComponent(path.replace(/^file:\/\//i, ''));
    } catch {
      return null;
    }
    if (path.startsWith('/') && WINDOWS_PATH.test(path.slice(1))) path = path.slice(1);
  } else {
    try {
      path = decodeURIComponent(path);
    } catch {
      // Keep the original href when it is not encoded.
    }
  }
  path = path.replace(/\\/g, '/').replace(/^\.\//, '');
  return path || null;
}
