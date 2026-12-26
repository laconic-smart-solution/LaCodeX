import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useSettingsStore } from '@/stores/settings';
import { ModelSwitcher } from './ModelPicker';
import { modelLabel } from './models';

const pick = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
  await user.click(screen.getByRole('button', { name: /^Model:/ }));
  await user.click(await screen.findByRole('menuitem', { name }));
};

describe('switching the model in a chat', () => {
  beforeEach(() => useSettingsStore.getState().update({ confirmModelSwitch: true }));

  it('names models the way people know them', () => {
    expect(modelLabel('claude-sonnet-5-5')).toBe('Sonnet 5.5');
    expect(modelLabel('claude-opus-5')).toBe('Opus 5');
    expect(modelLabel('something-else')).toBe('something-else');
  });

  it('asks every time, and switches only after a yes', async () => {
    const user = userEvent.setup();
    const onSwitch = vi.fn();
    render(<ModelSwitcher model="claude-sonnet-5-5" hasMessages onSwitch={onSwitch} />);
    await pick(user, 'Opus 5.5');
    expect(await screen.findByRole('dialog', { name: 'Switch model?' })).toHaveTextContent(
      'Opus 5.5 will re-read the whole session on your next message, which uses more of your usage.',
    );
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onSwitch).not.toHaveBeenCalled();

    await pick(user, 'Haiku 5.5');
    await user.click(await screen.findByRole('button', { name: 'Switch model' }));
    expect(onSwitch).toHaveBeenCalledExactlyOnceWith('claude-haiku-5-5');
    expect(useSettingsStore.getState().confirmModelSwitch).toBe(true);
  });

  it('stops asking after "Don’t ask again", and never asks in an empty chat', async () => {
    const user = userEvent.setup();
    const onSwitch = vi.fn();
    const { rerender } = render(<ModelSwitcher model="claude-sonnet-5-5" hasMessages={false} onSwitch={onSwitch} />);
    await pick(user, 'Opus 5.5');
    expect(onSwitch).toHaveBeenCalledTimes(1);

    rerender(<ModelSwitcher model="claude-sonnet-5-5" hasMessages onSwitch={onSwitch} />);
    await pick(user, 'Opus 5.5');
    await user.click(await screen.findByRole('checkbox', { name: 'Don’t ask again' }));
    await user.click(screen.getByRole('button', { name: 'Switch model' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await pick(user, 'Haiku 5.5');
    expect(onSwitch).toHaveBeenCalledTimes(3);
  });
});
