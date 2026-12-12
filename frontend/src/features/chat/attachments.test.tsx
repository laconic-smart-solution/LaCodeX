import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MAX_ATTACHMENTS, safeFileName, useAttachments } from './useAttachments';

describe('attachments', () => {
  it('makes file names safe to store', () => {
    expect(safeFileName('a:b?.png')).toBe('a_b_.png');
    expect(safeFileName('..secret')).toBe('secret');
    expect(safeFileName('con.txt')).toBe('_con.txt');
    expect(safeFileName('...')).toBe('file');
  });

  it('keeps at most the allowed number of files', () => {
    const { result } = renderHook(() => useAttachments(true));
    const files = Array.from({ length: MAX_ATTACHMENTS + 2 }, (_, i) => new File(['x'], `${i}.txt`));
    act(() => result.current.add(files));
    expect(result.current.items).toHaveLength(MAX_ATTACHMENTS);
  });
});
