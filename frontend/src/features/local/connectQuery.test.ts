import { describe, expect, it } from 'vitest';
import { connectQuery } from './connectQuery';

describe('connectQuery', () => {
  it('reads the service from a connect question', () => {
    expect(connectQuery('can i connect with google sheet??')).toBe('google sheet');
    expect(connectQuery('can i connect u with tiktok?')).toBe('tiktok');
  });

  it('ignores messages that are not asking to connect', () => {
    expect(connectQuery('summarize this sheet')).toBeNull();
  });
});
