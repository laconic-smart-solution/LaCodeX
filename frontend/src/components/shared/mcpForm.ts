/** Lines like `NAME=value` (or `Name: value` for headers) as an object; null when a line has no separator. */
export function parsePairs(text: string, separator: '=' | ':'): Record<string, string> | null {
  const out: Record<string, string> = {};
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const at = line.indexOf(separator);
    if (at < 1) return null;
    out[line.slice(0, at).trim()] = line.slice(at + 1).trim();
  }
  return out;
}
