/** Pulls the service name out of a connect request. Returns null when the message is not asking to connect. */
export function connectQuery(text: string): string | null {
  const cleaned = text.replace(/[?!.,]+$/g, '').trim();
  const match = cleaned.match(
    /\b(?:connect|link|log ?in|sign in)\b(?:\s+(?:me|u|you|us))?(?:\s+(?:with|to|into))?\s+(.+)$/i,
  );
  if (!match) return null;
  const query = match[1].replace(/^(?:my|the|a|an)\s+/i, '').trim();
  if (query.length < 2 || query.length > 80) return null;
  return query;
}
