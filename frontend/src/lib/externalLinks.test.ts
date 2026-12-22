import { describe, expect, it, vi } from 'vitest';
import { openExternalLink } from './externalLinks';

describe('account menu links', () => {
  it('opens a configured page in a new tab', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    openExternalLink('https://jeltpeaftxzpricing.laconic.co.th/');
    expect(open).toHaveBeenCalledWith(
      'https://jeltpeaftxzpricing.laconic.co.th/',
      '_blank',
      'noopener,noreferrer',
    );
    open.mockRestore();
  });
});
