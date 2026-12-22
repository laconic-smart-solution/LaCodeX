import { describe, expect, it } from 'vitest';
import { mentionedServers } from './mentionedServers';

describe('mentionedServers', () => {
  it('finds saved connections named in the message', () => {
    expect(mentionedServers('what is my vercel account', ['gmail', 'vercel'])).toEqual(['vercel']);
  });

  it('treats Telegram as the AdminHub connection', () => {
    expect(mentionedServers('can u send hello to telegram', ['adminhub', 'gmail'])).toEqual(['adminhub']);
  });
});
