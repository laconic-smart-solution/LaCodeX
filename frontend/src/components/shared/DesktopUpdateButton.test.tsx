import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { DesktopBridge } from '@/platform/desktop';
import { useUiStore } from '@/stores/ui';
import { DesktopUpdateButton } from './DesktopUpdateButton';

type Updates = NonNullable<DesktopBridge['updates']>;
type Status = Awaited<ReturnType<Updates['status']>>;
const ready: Status = { state: 'ready', build: 58, current: 57 };

function setup(platform = 'win32') {
  useUiStore.setState({ locale: 'en', toasts: [] });
  const updates = {
    status: vi.fn<Updates['status']>().mockResolvedValue(ready),
    apply: vi.fn<Updates['apply']>().mockResolvedValue({ ok: true }),
    onStatus: vi.fn<Updates['onStatus']>().mockReturnValue(vi.fn()),
  };
  window.laconicDesktop = { platform, updates } as unknown as DesktopBridge;
  return updates;
}

afterEach(() => {
  delete window.laconicDesktop;
  useUiStore.setState({ toasts: [] });
});

it('blocks double clicks and allows retry after a rejected restart', async () => {
  const updates = setup();
  let rejectRestart!: (error: Error) => void;
  updates.apply.mockReturnValueOnce(new Promise((_, reject) => { rejectRestart = reject; }));
  render(<DesktopUpdateButton />);
  fireEvent.click(await screen.findByRole('button', { name: /build 58/ }));
  const busy = screen.getByRole('button', { name: 'Restarting to finish the update' });
  expect(busy).toBeDisabled();
  fireEvent.click(busy);
  expect(updates.apply).toHaveBeenCalledTimes(1);
  await act(async () => rejectRestart(new Error('IPC unavailable')));
  expect(useUiStore.getState().toasts[0].description).toBe('IPC unavailable');
  expect(screen.getByRole('button', { name: /build 58/ })).toBeEnabled();
  updates.apply.mockResolvedValueOnce({ ok: false, error: 'Chat still saving' });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /build 58/ })); });
  expect(useUiStore.getState().toasts[1].description).toBe('Chat still saving');
  expect(screen.getByRole('button', { name: /build 58/ })).toBeEnabled();
});

it('keeps a newer event when the initial status arrives late', async () => {
  const updates = setup();
  updates.status.mockResolvedValue({ ...ready, state: 'idle' });
  const { unmount } = render(<DesktopUpdateButton collapsed />);
  const notify = updates.onStatus.mock.calls[0][0];
  await act(async () => notify(ready));
  expect(screen.getByRole('button', { name: /build 58/ })).toBeEnabled();
  act(() => notify({ ...ready, state: 'installing' }));
  expect(screen.getByRole('button')).toBeDisabled();
  act(() => notify({ ...ready, state: 'idle' }));
  expect(screen.queryByRole('button')).toBeNull();
  unmount();
  expect(updates.onStatus.mock.results[0].value).toHaveBeenCalledOnce();
});

it('offers to show the downloaded installer on macOS', async () => {
  const updates = setup('darwin');
  render(<DesktopUpdateButton />);
  const button = await screen.findByRole('button', { name: 'Show installer' });
  await act(async () => { fireEvent.click(button); });
  expect(updates.apply).toHaveBeenCalledOnce();
  expect(button).toBeEnabled();
});
