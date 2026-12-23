import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ChatEventItem } from '@/features/chat/ChatEventItem';
import { ChatPreviewProvider } from '@/features/preview/ChatPreviewContext';
import type { SessionEventEnvelope } from '@/realtime/types';
import { buildTimeline } from '@/stores/sessionEvents';
import bashDenied from '@/test/fixtures/agentSessions/bash-denied.json';
import budgetAlert from '@/test/fixtures/agentSessions/budget-alert.json';
import gatewayError from '@/test/fixtures/agentSessions/gateway-error.json';
import subagentTask from '@/test/fixtures/agentSessions/subagent-task.json';
import writeApproved from '@/test/fixtures/agentSessions/write-approved.json';

describe('ChatEventItem rendering across event types and fixtures', () => {
  it('renders sanitized markdown and strips script tags in assistant_message', () => {
    const ev: SessionEventEnvelope = {
      event_id: 'e-xss',
      session_id: 's1',
      sequence: 1,
      type: 'assistant_message',
      data: {
        content: 'Safe text <script>window.__xss=1</script> [docs](https://example.com)',
        model: 'claude-sonnet-5-5',
      },
      created_at: '2026-12-10T09:00:00Z',
    };
    const { container } = render(<ChatEventItem item={{ kind: 'event', key: ev.event_id, event: ev }} />);
    expect(screen.getByText(/Safe text/)).toBeInTheDocument();
    expect(container.querySelector('script')).toBeNull();
    const link = screen.getByRole('link', { name: 'docs' });
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('opens chat links and file paths in the session preview handlers', async () => {
    const user = userEvent.setup();
    const onOpenLink = vi.fn();
    const onOpenFile = vi.fn();
    const ev: SessionEventEnvelope = {
      event_id: 'e-preview',
      session_id: 's1',
      sequence: 1,
      type: 'assistant_message',
      data: {
        content: '[policy](https://example.com/policy) and [report](PetCare-Practice-Report.docx)',
        model: 'claude-sonnet-5-5',
      },
      created_at: '2026-12-10T09:00:00Z',
    };
    render(
      <ChatPreviewProvider onOpenLink={onOpenLink} onOpenFile={onOpenFile}>
        <ChatEventItem item={{ kind: 'event', key: ev.event_id, event: ev }} />
      </ChatPreviewProvider>,
    );
    await user.click(screen.getByRole('link', { name: 'policy' }));
    await user.click(screen.getByRole('link', { name: 'report' }));
    expect(onOpenLink).toHaveBeenCalledWith('https://example.com/policy');
    expect(onOpenFile).toHaveBeenCalledWith('PetCare-Practice-Report.docx');
  });

  it('renders Write tool card with Open button from write-approved fixture', async () => {
    const user = userEvent.setup();
    const onOpenFile = vi.fn();
    const items = buildTimeline(writeApproved as unknown as SessionEventEnvelope[], {});
    render(
      <div>
        {items.map((item) => (
          <ChatEventItem key={item.key} item={item} onOpenFile={onOpenFile} />
        ))}
      </div>,
    );

    expect(screen.getByText(/Create hello.py/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /open/i }));
    expect(onOpenFile).toHaveBeenCalledWith('hello.py');
    expect(screen.getByText(/Turn finished/i)).toBeInTheDocument();
  });

  it('renders denied Bash tool card with error output', () => {
    const items = buildTimeline(bashDenied as unknown as SessionEventEnvelope[], {});
    render(
      <div>
        {items.map((item) => (
          <ChatEventItem key={item.key} item={item} />
        ))}
      </div>,
    );
    expect(screen.getAllByText(/python scripts\/migrate.py --apply/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Permission denied by developer/)).toBeInTheDocument();
  });

  it('renders gateway error banner and budget alert banner + estimated usage', () => {
    const errItems = buildTimeline(gatewayError as unknown as SessionEventEnvelope[], {});
    const budgetItems = buildTimeline(budgetAlert as unknown as SessionEventEnvelope[], {});
    render(
      <div>
        {errItems.map((i) => (
          <ChatEventItem key={i.key} item={i} />
        ))}
        {budgetItems.map((i) => (
          <ChatEventItem key={i.key} item={i} />
        ))}
      </div>,
    );
    expect(screen.getAllByText('GATEWAY_ERROR').length).toBeGreaterThan(0);
    expect(screen.getByText('BUDGET_ALERT')).toBeInTheDocument();
    expect(screen.getAllByText(/estimated/i).length).toBeGreaterThan(0);
  });

  it('renders nested sub-agent Task tool with child Edit diff', () => {
    const items = buildTimeline(subagentTask as unknown as SessionEventEnvelope[], {});
    render(
      <div>
        {items.map((i) => (
          <ChatEventItem key={i.key} item={i} />
        ))}
      </div>,
    );
    expect(screen.getByText('Task')).toBeInTheDocument();
    expect(screen.getByText('2 steps')).toBeInTheDocument();
    expect(screen.getByText(/Resorce not found/)).toBeInTheDocument();
    expect(screen.getByText(/Resource not found/)).toBeInTheDocument();
  });

  it('hides thinking token system lines and shows live Thinking text', () => {
    const items = buildTimeline(
      [
        {
          event_id: 'sys-think',
          session_id: 's1',
          sequence: 1,
          type: 'system',
          data: { subtype: 'thinking_tokens' },
          created_at: '2026-12-22T09:00:00Z',
        },
      ],
      {},
      { __root__: 'The user wants a Telegram message.' },
    );
    render(
      <div>
        {items.map((item) => (
          <ChatEventItem key={item.key} item={item} />
        ))}
      </div>,
    );
    expect(screen.queryByText(/System: thinking_tokens/)).not.toBeInTheDocument();
    expect(screen.getByText('Thinking')).toBeInTheDocument();
    expect(screen.getByText(/The user wants a Telegram message/)).toBeInTheDocument();
  });
});
