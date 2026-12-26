import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { SessionEventEnvelope } from '@/realtime/types';
import { buildTimeline } from '@/stores/sessionEvents';
import { ChatTimeline } from './ChatTimeline';
import { TASK_LIST_TOOL } from './taskList';

let sequence = 0;
const event = (type: string, data: Record<string, unknown>) =>
  ({ event_id: `e${++sequence}`, session_id: 's1', sequence, type, data, created_at: '2026-12-26T08:00:00Z' }) as SessionEventEnvelope;
const plan = (statuses: string[], extra: Record<string, unknown> = {}) =>
  event('tool_call', {
    tool_use_id: `plan-${sequence}`,
    name: TASK_LIST_TOOL,
    input: { intro: 'I will test the chat.', steps: statuses.map((status, i) => ({ title: `Step ${i + 1}`, status })) },
    ...extra,
  });
const show = (events: SessionEventEnvelope[]) => render(<ChatTimeline items={buildTimeline(events, {})} />);

describe('task list', () => {
  it('shows only the newest list, under the latest message, while Claude works', () => {
    const { container } = show([
      event('user_message', { content: 'Go' }),
      plan(['in_progress', 'pending']),
      event('assistant_message', { content: 'Halfway there' }),
      plan(['completed', 'in_progress']),
      event('assistant_message', { content: 'Second message' }),
    ]);
    expect(screen.getAllByRole('region', { name: 'Task list' })).toHaveLength(1);
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Step 1 (done)', 'Step 2 (in progress)']);
    expect(container.querySelector('.animate-spin')).not.toBeNull();
    const text = container.textContent ?? '';
    expect(text.indexOf('Second message')).toBeLessThan(text.indexOf('I will test the chat.'));
    expect(text).not.toContain(TASK_LIST_TOOL);
  });

  it('moves above the answer and stops spinning when the turn ends', () => {
    const { container } = show([
      event('user_message', { content: 'Go' }),
      plan(['completed', 'in_progress']),
      event('assistant_message', { content: 'Final answer' }),
      event('session_completed', { is_error: false }),
    ]);
    const text = container.textContent ?? '';
    expect(text.indexOf('I will test the chat.')).toBeLessThan(text.indexOf('Final answer'));
    expect(screen.getByRole('region', { name: 'Task list' }).querySelector('.animate-spin')).toBeNull();
  });

  it('keeps one card per turn and ignores broken or helper-agent lists', () => {
    show([
      event('user_message', { content: 'First' }),
      plan(['completed']),
      event('session_completed', {}),
      event('user_message', { content: 'Second' }),
      plan(['pending']),
      event('tool_call', { tool_use_id: 'bad', name: TASK_LIST_TOOL, input: { steps: 'oops' } }),
      event('tool_call', { tool_use_id: 'agent', name: 'Task', input: {} }),
      plan(['pending', 'pending', 'pending'], { parent_tool_use_id: 'agent' }),
    ]);
    expect(screen.getAllByRole('region', { name: 'Task list' })).toHaveLength(2);
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
  });
});
