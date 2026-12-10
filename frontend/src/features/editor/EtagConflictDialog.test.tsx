import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { EtagConflictDialog } from '@/features/editor/EtagConflictDialog';

describe('EtagConflictDialog', () => {
  it('renders conflict options and fires reload, diff, and overwrite callbacks', async () => {
    const user = userEvent.setup();
    const onReload = vi.fn();
    const onOverwrite = vi.fn();
    const onViewDiff = vi.fn();
    const onCancel = vi.fn();

    render(
      <EtagConflictDialog
        open
        filePath="src/main.py"
        requestId="req-etag-99"
        onReloadTheirs={onReload}
        onOverwriteMine={onOverwrite}
        onViewDiff={onViewDiff}
        onCancel={onCancel}
      />,
    );

    expect(screen.getByText('Save conflict detected')).toBeInTheDocument();
    expect(screen.getByText('src/main.py')).toBeInTheDocument();
    expect(screen.getByText(/req-etag-99/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /compare mine vs/i }));
    expect(onViewDiff).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: /reload server version/i }));
    expect(onReload).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: /overwrite server version/i }));
    expect(onOverwrite).toHaveBeenCalledTimes(1);
  });
});
