import bashDenied from '@/test/fixtures/agentSessions/bash-denied.json';
import budgetAlert from '@/test/fixtures/agentSessions/budget-alert.json';
import destructiveHighRisk from '@/test/fixtures/agentSessions/destructive-high-risk.json';
import gatewayError from '@/test/fixtures/agentSessions/gateway-error.json';
import plainReply from '@/test/fixtures/agentSessions/plain-reply.json';
import reconnectGapBackfill from '@/test/fixtures/agentSessions/reconnect-gap-backfill.json';
import subagentTask from '@/test/fixtures/agentSessions/subagent-task.json';
import writeApproved from '@/test/fixtures/agentSessions/write-approved.json';
import type { AgentClientFrame, SessionEventEnvelope } from './types';
import type { WebSocketLike } from './agentSocket';

export interface RecordedFixtureMeta {
  id: string;
  label: string;
  description: string;
  events: SessionEventEnvelope[];
}

export const RECORDED_FIXTURES: RecordedFixtureMeta[] = [
  {
    id: 'plain-reply',
    label: 'Plain reply with streaming',
    description: 'Thinking, text_delta streaming, final markdown + code block, usage, completed.',
    events: plainReply as unknown as SessionEventEnvelope[],
  },
  {
    id: 'write-approved',
    label: 'Write tool + approval approved',
    description: 'Write tool call triggering approval dialog, approved, file_changed emitted.',
    events: writeApproved as unknown as SessionEventEnvelope[],
  },
  {
    id: 'bash-denied',
    label: 'Bash tool denied',
    description: 'Bash command approval denied by developer with error tool_result.',
    events: bashDenied as unknown as SessionEventEnvelope[],
  },
  {
    id: 'destructive-high-risk',
    label: 'High-risk destructive approval',
    description: 'Pending high-risk Bash approval requiring double confirmation.',
    events: destructiveHighRisk as unknown as SessionEventEnvelope[],
  },
  {
    id: 'gateway-error',
    label: 'Gateway error',
    description: 'LiteLLM 503 error banner and FAILED session state.',
    events: gatewayError as unknown as SessionEventEnvelope[],
  },
  {
    id: 'budget-alert',
    label: 'Budget alert',
    description: '80% budget threshold alert banner alongside turn output.',
    events: budgetAlert as unknown as SessionEventEnvelope[],
  },
  {
    id: 'subagent-task',
    label: 'Sub-agent Task (nested tools)',
    description: 'Task tool with nested Grep and Edit cards via parent_tool_use_id.',
    events: subagentTask as unknown as SessionEventEnvelope[],
  },
  {
    id: 'reconnect-gap-backfill',
    label: 'Reconnect mid-turn (backfill)',
    description: 'Demonstrates dropping partial text_delta and backfilling persisted events.',
    events: reconnectGapBackfill as unknown as SessionEventEnvelope[],
  },
];

/**
 * In-memory fake WebSocket used both in unit tests and when `?mock=1` is enabled in the browser
 * so developers can inspect and interact with every chat/approval state without a live model key.
 */
export class FakeAgentWebSocket implements WebSocketLike {
  readyState = 0; // CONNECTING
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;

  sentFrames: AgentClientFrame[] = [];
  private timers: Array<ReturnType<typeof setTimeout>> = [];
  private readonly sessionId: string;
  private readonly fixtureEvents: SessionEventEnvelope[];
  private readonly stepDelayMs: number;
  private nextSeq = 100;

  constructor(options: {
    sessionId: string;
    events: SessionEventEnvelope[];
    stepDelayMs?: number;
    autoPlay?: boolean;
  }) {
    this.sessionId = options.sessionId;
    this.fixtureEvents = options.events.map((e) => ({
      ...e,
      session_id: options.sessionId,
    }));
    this.stepDelayMs = options.stepDelayMs ?? 180;

    if (options.autoPlay !== false) {
      const openTimer = setTimeout(() => {
        this.readyState = 1; // OPEN
        this.onopen?.(new Event('open'));
        this.emit({
          type: 'ws.connected',
          data: { session_id: this.sessionId, status: 'CREATED', after_sequence: 0 },
        });
        this.emit({ type: 'ws.replay_complete', data: { last_sequence: 0 } });
        this.playFixture();
      }, 25);
      this.timers.push(openTimer);
    }
  }

  emit(payload: unknown): void {
    if (this.readyState !== 1) return;
    this.onmessage?.(new MessageEvent('message', { data: JSON.stringify(payload) }));
  }

  private playFixture(): void {
    this.fixtureEvents.forEach((ev, idx) => {
      const t = setTimeout(() => {
        this.emit(ev);
      }, (idx + 1) * this.stepDelayMs);
      this.timers.push(t);
    });
  }

  send(raw: string): void {
    const frame = JSON.parse(raw) as AgentClientFrame;
    this.sentFrames.push(frame);

    if (frame.type === 'ping') {
      this.emit({ type: 'ws.pong', data: {} });
      return;
    }

    if (frame.type === 'approval_decision') {
      const status = frame.decision === 'approve' ? 'APPROVED' : 'DENIED';
      this.emit({
        type: 'ws.ack',
        data: { for: 'approval_decision', approval_id: frame.approval_id, status },
      });
      this.emit({
        event_id: `mock-res-${Date.now()}`,
        session_id: this.sessionId,
        sequence: ++this.nextSeq,
        type: 'permission_resolved',
        data: { approval_id: frame.approval_id, status, decided_by: 'developer' },
        created_at: new Date().toISOString(),
        ephemeral: false,
      });
      this.emit({
        event_id: `mock-st-${Date.now()}`,
        session_id: this.sessionId,
        sequence: ++this.nextSeq,
        type: 'session_status',
        data: { status: 'COMPLETED', previous: 'WAITING_FOR_APPROVAL' },
        created_at: new Date().toISOString(),
        ephemeral: false,
      });
      return;
    }

    if (frame.type === 'user_message') {
      const cmdId = `mock-cmd-${Date.now()}`;
      this.emit({ type: 'ws.ack', data: { for: 'user_message', command_id: cmdId } });
      this.emit({
        event_id: `mock-u-${Date.now()}`,
        session_id: this.sessionId,
        sequence: ++this.nextSeq,
        type: 'user_message',
        data: { content: frame.content, command_id: cmdId },
        created_at: new Date().toISOString(),
        ephemeral: false,
      });
      const replyTimer = setTimeout(() => {
        this.emit({
          event_id: `mock-a-${Date.now()}`,
          session_id: this.sessionId,
          sequence: ++this.nextSeq,
          type: 'assistant_message',
          data: {
            content: `[Mock reply] Received your prompt: "${frame.content}"`,
            model: 'claude-sonnet-5-5',
          },
          created_at: new Date().toISOString(),
          ephemeral: false,
        });
      }, 250);
      this.timers.push(replyTimer);
      return;
    }

    if (frame.type === 'interrupt' || frame.type === 'stop') {
      this.emit({ type: 'ws.ack', data: { for: frame.type } });
      if (frame.type === 'stop') {
        this.emit({
          event_id: `mock-stop-${Date.now()}`,
          session_id: this.sessionId,
          sequence: ++this.nextSeq,
          type: 'session_status',
          data: { status: 'STOPPED' },
          created_at: new Date().toISOString(),
          ephemeral: false,
        });
      }
    }
  }

  close(code = 1000, reason = ''): void {
    this.timers.forEach(clearTimeout);
    this.timers = [];
    this.readyState = 3; // CLOSED
    this.onclose?.(new CloseEvent('close', { code, reason }));
  }
}
