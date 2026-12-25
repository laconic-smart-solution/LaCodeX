import { act, render, renderHook, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { PendingAttachments } from './attachments';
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

  it('opens a chat image in a large preview', async () => {
    const user = userEvent.setup();
    const preview = 'data:image/png;base64,aaa';
    render(
      <PendingAttachments
        items={[{ id: '1', file: new File(['x'], 'shot.png', { type: 'image/png' }), preview }]}
        onRemove={() => undefined}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'View shot.png' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'shot.png' })).toHaveAttribute('src', preview);
    await user.click(screen.getByRole('button', { name: 'Close image' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
