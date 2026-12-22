const ALIASES: Record<string, string[]> = {
  adminhub: ['adminhub', 'telegram', 'tg'],
  gmail: ['gmail', 'google mail'],
  'google-sheets': ['google sheets', 'google sheet', 'sheets'],
  'google-drive': ['google drive', 'drive'],
  'google-calendar': ['google calendar', 'calendar'],
  tiktok: ['tiktok', 'tik tok'],
  vercel: ['vercel'],
};

function mentions(text: string, phrase: string): boolean {
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i').test(text);
}

/** Saved connections named in the message, including Telegram for AdminHub. */
export function mentionedServers(text: string, serverNames: string[]): string[] {
  return serverNames.filter((name) => {
    const aliases = ALIASES[name] ?? [name];
    return aliases.some((alias) => mentions(text, alias)) || mentions(text, name);
  });
}
