import { beforeEach, describe, expect, it } from 'vitest';
import type { SessionEventEnvelope } from '@/realtime/types';
import { buildTimeline, useSessionEventsStore } from '@/stores/sessionEvents';
import plainReply from '@/test/fixtures/agentSessions/plain-reply.json';
import reconnectFixture from '@/test/fixtures/agentSessions/reconnect-gap-backfill.json';
import subagentFixture from '@/test/fixtures/agentSessions/subagent-task.json';

describe('sessionEvents store', () => {
  beforeEach(() => {
    useSessionEventsStore.setState({ sessions: {} });
  });

  it('orders events, ignores duplicates, and replaces text_delta with assistant_message', () => {
    const store = useSessionEventsStore.getState();
    const sid = 'mock-session-plain';
    store.ensureSession(sid, 'CREATED');

    for (const ev of plainReply as unknown as SessionEventEnvelope[]) {
      store.ingestEvent(ev);
    }

    // Re-ingesting already seen sequences must be ignored
    const dupAccepted = store.ingestEvent((plainReply as unknown as SessionEventEnvelope[])[0]!);
    expect(dupAccepted).toBe(false);

    const state = useSessionEventsStore.getState().sessions[sid]!;
    expect(state.lastSequence).toBe(9);
    expect(state.status).toBe('COMPLETED');
    // Streaming buffer cleared after assistant_message arrived
    expect(Object.keys(state.streamingBuffers)).toHaveLength(0);
    expect(state.totalInputTokens).toBe(420);
    expect(state.totalOutputTokens).toBe(118);
  });

  it('drops partial text_delta buffer on reconnect and replays missed persisted events', () => {
    const store = useSessionEventsStore.getState();
    const events = reconnectFixture as unknown as SessionEventEnvelope[];
    const sid = 'mock-session-reconnect';

    // Deliver first 3 events (seq 1, 2, ephemeral text_delta)
    store.ingestEvent(events[0]!);
    store.ingestEvent(events[1]!);
    store.ingestEvent(events[2]!);

    expect(useSessionEventsStore.getState().sessions[sid]!.streamingBuffers.__root__).toContain(
      'Partial text before drop',
    );

    // Simulate reconnect (ws.connected clears streaming buffers)
    store.onSocketConnected(sid, 'RUNNING');
    expect(useSessionEventsStore.getState().sessions[sid]!.streamingBuffers).toEqual({});

    // Backfill remaining persisted events (seq 3..6)
    for (const ev of events.slice(3)) {
      store.ingestEvent(ev);
    }
    const finalState = useSessionEventsStore.getState().sessions[sid]!;
    expect(finalState.lastSequence).toBe(6);
    expect(finalState.status).toBe('COMPLETED');
  });

  it('prepends an earlier page without dropping the latest sequence', () => {
    const store = useSessionEventsStore.getState();
    const events = (plainReply as unknown as SessionEventEnvelope[]).filter((event) => event.sequence !== null);
    const sid = 'mock-session-plain';
    store.ensureSession(sid, 'CREATED');
    for (const ev of events.slice(5)) {
      store.ingestEvent(ev);
    }
    store.prependEvents(sid, events.slice(0, 5));
    const state = useSessionEventsStore.getState().sessions[sid]!;
    expect(state.events.map((event) => event.sequence)).toEqual(events.map((event) => event.sequence));
    expect(state.lastSequence).toBe(9);
    expect(state.status).toBe('COMPLETED');
  });

  it('merges overlapping desktop events with saved history without losing the end of the turn', () => {
    const store = useSessionEventsStore.getState();
    const sid = 'local';
    const base = { session_id: sid, created_at: '2026-12-24T01:00:00Z' };
    const usage = { ...base, event_id: 'live-usage', sequence: 1, type: 'usage', data: { output_tokens: 901 } };
    store.ingestEvent(usage);
    store.ingestEvent({
      ...base, event_id: 'done', sequence: 2, type: 'session_status', data: { status: 'COMPLETED' },
    });
    store.hydrateLocalHistory(sid, [
      { ...base, event_id: 'running', sequence: 97, type: 'session_status', data: { status: 'RUNNING' } },
      { ...base, event_id: 'answer', sequence: 98, type: 'assistant_message', data: { content: 'Here it is.' } },
      { ...usage, event_id: 'stored-usage', sequence: 99, data: { ...usage.data, client_event_id: usage.event_id } },
    ]);
    const stream = useSessionEventsStore.getState().sessions[sid]!;
    expect(stream.events.map((event) => event.sequence)).toEqual([97, 98, 99, 100]);
    expect(stream.totalOutputTokens).toBe(901);
    expect(stream.status).toBe('COMPLETED');
    expect(stream.localHistorySequence).toBe(99);
    store.hydrateLocalHistory(sid, [
      { ...base, event_id: 'stored-done', sequence: 100, type: 'session_status',
        data: { status: 'COMPLETED', client_event_id: 'done' } },
    ]);
    const reopened = useSessionEventsStore.getState().sessions[sid]!;
    expect(reopened.events).toHaveLength(4);
    expect(reopened.totalOutputTokens).toBe(901);
    expect(reopened.localHistorySequence).toBe(100);
  });

  it('keeps only the first Initialized line when a chat is reopened', () => {
    const events: SessionEventEnvelope[] = [
      {
        event_id: 'init-1',
        session_id: 's-init',
        sequence: 1,
        type: 'system',
        data: { subtype: 'init', model: 'claude-sonnet-5-5', permission_mode: 'acceptEdits', tools: ['WebSearch'] },
        created_at: '2026-12-23T10:00:00Z',
      },
      {
        event_id: 'hello',
        session_id: 's-init',
        sequence: 2,
        type: 'user_message',
        data: { content: 'Hello' },
        created_at: '2026-12-23T10:00:01Z',
      },
      {
        event_id: 'init-2',
        session_id: 's-init',
        sequence: 3,
        type: 'system',
        data: { subtype: 'init', model: 'claude-sonnet-5-5', permission_mode: 'acceptEdits', tools: ['WebSearch'] },
        created_at: '2026-12-23T10:00:02Z',
      },
    ];
    const timeline = buildTimeline(events, {});
    const inits = timeline.filter(
      (item) => item.kind === 'event' && item.event.type === 'system' && (item.event.data as { subtype?: string }).subtype === 'init',
    );
    expect(inits).toHaveLength(1);
    expect(inits[0]?.kind === 'event' && inits[0].event.event_id).toBe('init-1');
  });

  it('hides recovered model retries and keeps only the latest unresolved retry', () => {
    const recovered: SessionEventEnvelope[] = [
      {
        event_id: 'retry-1',
        session_id: 's-retry',
        sequence: 1,
        type: 'system',
        data: { subtype: 'api_retry', message: 'The model request failed and will be retried.' },
        created_at: '2026-12-23T08:00:00Z',
      },
      {
        event_id: 'retry-2',
        session_id: 's-retry',
        sequence: 2,
        type: 'system',
        data: { subtype: 'api_retry', message: 'The model request failed and will be retried.' },
        created_at: '2026-12-23T08:00:01Z',
      },
      {
        event_id: 'hello',
        session_id: 's-retry',
        sequence: 3,
        type: 'user_message',
        data: { content: 'Hello' },
        created_at: '2026-12-23T08:00:02Z',
      },
      {
        event_id: 'reply',
        session_id: 's-retry',
        sequence: 4,
        type: 'assistant_message',
        data: { content: 'Hi' },
        created_at: '2026-12-23T08:00:03Z',
      },
    ];
    const recoveredTimeline = buildTimeline(recovered, {});
    expect(recoveredTimeline.some((item) => item.kind === 'event' && item.event.type === 'system')).toBe(false);

    const stillFailing = recovered.slice(0, 2);
    const failingTimeline = buildTimeline(stillFailing, {});
    const retries = failingTimeline.filter((item) => item.kind === 'event' && item.event.type === 'system');
    expect(retries).toHaveLength(1);
    expect(retries[0]?.kind === 'event' && retries[0].event.event_id).toBe('retry-2');
  });

  it('merges tool_call/tool_result and nests child tools under Task via parent_tool_use_id', () => {
    const store = useSessionEventsStore.getState();
    const sid = 'mock-session-subagent';

    for (const ev of subagentFixture as unknown as SessionEventEnvelope[]) {
      store.ingestEvent(ev);
    }

    const s = useSessionEventsStore.getState().sessions[sid]!;
    const timeline = buildTimeline(s.events, s.streamingBuffers, s.thinkingBuffers);
    const taskCard = timeline.find((item) => item.kind === 'tool' && item.name === 'Task');
    expect(taskCard).toBeDefined();
    if (taskCard && taskCard.kind === 'tool') {
      expect(taskCard.status).toBe('completed');
      expect(taskCard.result).toContain('Fixed 1 spelling error');
      expect(taskCard.children).toHaveLength(2);
      const childNames = taskCard.children
        .filter((c) => c.kind === 'tool')
        .map((c) => c.name);
      expect(childNames).toEqual(['Grep', 'Edit']);
    }
  });
});

it('counts each turn once, also in chats saved when events held running totals', () => {
  useSessionEventsStore.setState({ sessions: {} });
  const usage = (sequence: number, data: object) =>
    ({ event_id: `e${sequence}`, session_id: 'old', sequence, type: 'usage', timestamp: '2026-12-26T00:00:00Z', data }) as unknown as SessionEventEnvelope;
  const store = useSessionEventsStore.getState();
  store.ensureSession('old', 'COMPLETED');
  ['0.0569', '0.117', '0', '0.1297'].forEach((cost, i) => store.ingestEvent(usage(i + 1, { estimated_cost_usd: cost })));
  store.ingestEvent(usage(5, { estimated_cost_usd: '0.02', cost_scope: 'turn' }));
  expect(useSessionEventsStore.getState().sessions.old!.totalEstimatedCostUsd).toBeCloseTo(0.1497, 6);
});
