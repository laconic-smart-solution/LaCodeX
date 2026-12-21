import { describe, expect, it } from 'vitest';
import { incompleteDownload } from './installers';

describe('incompleteDownload', () => {
  it('rejects a short installer and accepts the full size', () => {
    expect(incompleteDownload(100, 247248167)).toBe(true);
    expect(incompleteDownload(247248167, 247248167)).toBe(false);
    expect(incompleteDownload(10, 0)).toBe(false);
  });
});
