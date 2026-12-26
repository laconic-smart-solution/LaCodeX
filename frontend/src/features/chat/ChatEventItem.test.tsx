import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ChatEventItem } from '@/features/chat/ChatEventItem';
import { ChatTimeline } from '@/features/chat/ChatTimeline';
import { MarkdownMessage } from '@/features/chat/MarkdownMessage';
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

  it('opens plain web addresses on the right, whole', async () => {
    const onOpenLink = vi.fn();
    const onOpenFile = vi.fn();
    render(
      <ChatPreviewProvider onOpenLink={onOpenLink} onOpenFile={onOpenFile}>
        <MarkdownMessage
          content={
            'Here it is: **https://zenichub.com/en**\n\n- Office space: https://zenichub.com/en/office-space\n- Page: https://zenichub.com/a/index.html'
          }
        />
      </ChatPreviewProvider>,
    );
    for (const url of [
      'https://zenichub.com/en',
      'https://zenichub.com/en/office-space',
      'https://zenichub.com/a/index.html',
    ]) {
      await userEvent.click(screen.getByRole('link', { name: url }));
      expect(onOpenLink).toHaveBeenLastCalledWith(url);
    }
    expect(onOpenFile).not.toHaveBeenCalled();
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
      <ChatTimeline items={items} onOpenFile={onOpenFile} />,
    );

    expect(screen.getByText(/Edited 1 file/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /hello.py/i }));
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

  it('renders nested sub-agent Task tool with child Edit diff', async () => {
    const user = userEvent.setup();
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
    expect(screen.queryByText(/Resorce not found/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Task/i }));
    await user.click(screen.getByRole('button', { name: /src\/errors.py/i }));
    expect(screen.getByText(/Resorce not found/)).toBeInTheDocument();
    expect(screen.getByText(/Resource not found/)).toBeInTheDocument();
  });

  it('keeps completed WebSearch and ToolSearch output collapsed', () => {
    const events: SessionEventEnvelope[] = [
      {
        event_id: 'search-call',
        session_id: 's1',
        sequence: 1,
        type: 'tool_call',
        data: {
          tool_use_id: 'tool-search',
          name: 'ToolSearch',
          input: { query: 'select:WebSearch' },
        },
        created_at: '2026-12-23T10:00:00Z',
      },
      {
        event_id: 'search-result',
        session_id: 's1',
        sequence: 2,
        type: 'tool_result',
        data: {
          tool_use_id: 'tool-search',
          name: 'ToolSearch',
          content: '{"type":"tool_reference","tool_name":"WebSearch"}',
        },
        created_at: '2026-12-23T10:00:01Z',
      },
      {
        event_id: 'web-call',
        session_id: 's1',
        sequence: 3,
        type: 'tool_call',
        data: {
          tool_use_id: 'web-search',
          name: 'WebSearch',
          input: { query: 'Zenichub coworking space website' },
        },
        created_at: '2026-12-23T10:00:02Z',
      },
      {
        event_id: 'web-result',
        session_id: 's1',
        sequence: 4,
        type: 'tool_result',
        data: {
          tool_use_id: 'web-search',
          name: 'WebSearch',
          content: 'Web search results for query Zenichub coworking space website',
        },
        created_at: '2026-12-23T10:00:03Z',
      },
    ];
    const items = buildTimeline(events, {});
    render(
      <div>
        {items.map((item) => (
          <ChatEventItem key={item.key} item={item} />
        ))}
      </div>,
    );
    expect(screen.getByText('ToolSearch')).toBeInTheDocument();
    expect(screen.getByText('WebSearch')).toBeInTheDocument();
    expect(screen.queryByText(/tool_reference/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Web search results for query/)).not.toBeInTheDocument();
  });

  it('hides thinking token system lines and shows live Thinking text', async () => {
    const user = userEvent.setup();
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
    expect(screen.queryByText(/The user wants a Telegram message/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Thinking/ }));
    expect(screen.getByText(/The user wants a Telegram message/)).toBeInTheDocument();
  });

  it('keeps a finished thinking process closed until the user opens it', async () => {
    const user = userEvent.setup();
    const items = buildTimeline(
      [
        {
          event_id: 'think-done',
          session_id: 's1',
          sequence: 1,
          type: 'thinking',
          data: { text: 'Look up the role names before changing them.' },
          created_at: '2026-12-25T03:50:00Z',
        },
      ],
      {},
    );
    render(
      <div>
        {items.map((item) => (
          <ChatEventItem key={item.key} item={item} />
        ))}
      </div>,
    );
    expect(screen.getByText('Thought briefly')).toBeInTheDocument();
    expect(screen.queryByText(/Look up the role names/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Thought briefly/ }));
    expect(screen.getByText(/Look up the role names/)).toBeInTheDocument();
  });

  it('shows the model connection error instead of a bare api_retry line', () => {
    const ev: SessionEventEnvelope = {
      event_id: 'sys-api',
      session_id: 's1',
      sequence: 1,
      type: 'system',
      data: {
        subtype: 'api_error',
        message: 'Could not connect through the proxy',
        retryAttempt: 2,
        maxRetries: 10,
      },
      created_at: '2026-12-23T05:11:00Z',
    };
    render(<ChatEventItem item={{ kind: 'event', key: ev.event_id, event: ev }} />);
    expect(screen.getByText('Could not reach the model')).toBeInTheDocument();
    expect(screen.getByText('Could not connect through the proxy')).toBeInTheDocument();
    expect(screen.getByText('Retry 2 of 10')).toBeInTheDocument();
    expect(screen.queryByText(/System: api_retry/)).not.toBeInTheDocument();
  });
});
