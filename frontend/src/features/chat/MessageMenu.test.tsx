import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionEventEnvelope } from '@/realtime/types';
import { useChaptersStore } from '@/stores/chapters';
import { buildTimeline } from '@/stores/sessionEvents';
import { ChatTimeline } from './ChatTimeline';
import type { MessageActions } from './messageActions';
import { messageKey, messageLabel } from './messageText';

const MARKDOWN = [
  '## Plan',
  '',
  'Use **bold** and [docs](https://example.com).',
  '',
  '- one',
  '- two',
  '',
  '```ts',
  'const a = 1;',
  'const b = 2;',
  '```',
].join('\n');

function event(type: string, data: Record<string, unknown>, id = 'e1'): SessionEventEnvelope {
  return { event_id: id, session_id: 's1', sequence: 1, type, data, created_at: '2026-12-26T00:00:00Z' } as SessionEventEnvelope;
}

const answer = event('assistant_message', { content: MARKDOWN, message_id: 'msg_1' });

function show(ev: SessionEventEnvelope, messageActions?: MessageActions) {
  return render(<ChatTimeline items={buildTimeline([ev], {})} messageActions={messageActions} />);
}

const openMenu = () => fireEvent.contextMenu(screen.getByRole('group'));

describe('message right-click menu', () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  beforeEach(() => {
    writeText.mockClear();
    window.localStorage.clear();
    useChaptersStore.setState({ bySession: {} });
  });

  it('copies readable text or the original Markdown', async () => {
    const user = userEvent.setup();
    vi.spyOn(navigator.clipboard, 'writeText').mockImplementation(writeText);
    show(answer);
    openMenu();
    await user.click(await screen.findByRole('menuitem', { name: 'Copy message' }));
    expect(writeText).toHaveBeenLastCalledWith(
      'Plan\n\nUse bold and docs.\n\n• one\n• two\n\nconst a = 1;\nconst b = 2;',
    );
    openMenu();
    await user.click(await screen.findByRole('menuitem', { name: 'Copy message as Markdown' }));
    expect(writeText).toHaveBeenLastCalledWith(MARKDOWN);
  });

  it('shows only the actions the page supports', async () => {
    show(answer);
    openMenu();
    expect(await screen.findAllByRole('menuitem')).toHaveLength(2);
  });

  it('runs attach, pin and fork for this message', async () => {
    const user = userEvent.setup();
    const actions = { attach: vi.fn(), togglePin: vi.fn(), fork: vi.fn() };
    show(answer, actions);
    openMenu();
    await user.click(await screen.findByRole('menuitem', { name: 'Attach message as context' }));
    expect(actions.attach).toHaveBeenCalledWith(MARKDOWN);
    openMenu();
    await user.click(await screen.findByRole('menuitem', { name: 'Pin as chapter' }));
    expect(actions.togglePin).toHaveBeenCalledWith(answer, expect.stringContaining('Plan Use bold'));
    openMenu();
    await user.click(await screen.findByRole('menuitem', { name: /Fork from here/ }));
    expect(actions.fork).toHaveBeenCalledWith(answer);
  });

  it('leaves links to the browser menu', () => {
    show(answer);
    fireEvent.contextMenu(screen.getByRole('link', { name: 'docs' }));
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('keeps a pin across reloads and after a live message is saved', () => {
    const live = event('user_message', { content: 'hi' }, 'live-1');
    const saved = event('user_message', { content: 'hi', client_event_id: 'live-1' }, 'server-1');
    expect(messageKey(saved)).toBe(messageKey(live));
    const pin = { key: messageKey(live), label: messageLabel('**hi**'), at: live.created_at };
    useChaptersStore.getState().toggle('s1', pin);
    useChaptersStore.setState({ bySession: {} });
    useChaptersStore.getState().open('s1');
    expect(useChaptersStore.getState().bySession.s1).toEqual([{ ...pin, label: 'hi' }]);
    useChaptersStore.getState().toggle('s1', pin);
    expect(useChaptersStore.getState().bySession.s1).toEqual([]);
  });
});
