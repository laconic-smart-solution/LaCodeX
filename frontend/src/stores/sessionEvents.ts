import { create } from 'zustand';
import type { ApprovalOut, SessionStatus } from '@/api/types';
import type {
  AssistantMessageData,
  PermissionRequestData,
  PermissionResolvedData,
  SessionEventEnvelope,
  SessionStatusData,
  SystemEventData,
  TextDeltaData,
  ThinkingData,
  ToolCallData,
  ToolResultData,
  ToolStatusData,
  UsageEventData,
} from '@/realtime/types';

export interface PendingApproval {
  approval_id: string;
  session_id: string;
  tool_name: string;
  tool_use_id?: string | null;
  tool_input: Record<string, unknown>;
  risk_level: string;
  reason?: string | null;
  expires_at: string;
}

export interface SessionInitInfo {
  model?: string;
  tools?: string[];
  permission_mode?: string;
}

export interface SessionStreamState {
  sessionId: string;
  events: SessionEventEnvelope[];
  lastSequence: number;
  /** Last acknowledged REST sequence, excluding provisional desktop events. */
  localHistorySequence?: number;
  streamingBuffers: Record<string, string>;
  thinkingBuffers: Record<string, string>;
  status: SessionStatus | null;
  pendingApprovals: Record<string, PendingApproval>;
  initInfo: SessionInitInfo | null;
  replayComplete: boolean;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalEstimatedCostUsd: number;
  /** Last chat total sent by a version that reported running totals instead of the turn's own cost. */
  runningCostUsd: number;
}

function createEmptySession(sessionId: string): SessionStreamState {
  return {
    sessionId,
    events: [],
    lastSequence: 0,
    streamingBuffers: {},
    thinkingBuffers: {},
    status: null,
    pendingApprovals: {},
    initInfo: null,
    replayComplete: false,
    totalInputTokens: 0,
    totalOutputTokens: 0,
    totalEstimatedCostUsd: 0,
    runningCostUsd: 0,
  };
}

const ROOT_STREAM_KEY = '__root__';

function turnCost(d: UsageEventData, running: number): { turn: number; running: number } {
  const cost = Number(d.estimated_cost_usd ?? 0);
  if (d.cost_scope === 'turn') return { turn: cost, running };
  if (!cost) return { turn: 0, running };
  return { turn: cost < running ? cost : cost - running, running: cost };
}

function applyPersistedEvent(session: SessionStreamState, event: SessionEventEnvelope): void {
  if (event.sequence === null) return;
  session.events.push(event);
  session.lastSequence = Math.max(session.lastSequence, event.sequence);
  if (event.type === 'assistant_message') {
    const d = event.data as unknown as AssistantMessageData;
    const key = d.parent_tool_use_id || ROOT_STREAM_KEY;
    delete session.streamingBuffers[key];
  } else if (event.type === 'thinking') {
    const d = event.data as unknown as ThinkingData;
    const key = d.parent_tool_use_id || ROOT_STREAM_KEY;
    delete session.thinkingBuffers[key];
  } else if (event.type === 'session_status') {
    const d = event.data as unknown as SessionStatusData;
    if (d.status) session.status = d.status;
  } else if (event.type === 'system') {
    const d = event.data as unknown as SystemEventData;
    if (d.subtype === 'init') {
      session.initInfo = {
        model: d.model,
        tools: d.tools,
        permission_mode: d.permission_mode,
      };
    }
  } else if (event.type === 'permission_request') {
    const d = event.data as unknown as PermissionRequestData;
    if (d.approval_id) {
      session.pendingApprovals[d.approval_id] = {
        approval_id: d.approval_id,
        session_id: session.sessionId,
        tool_name: d.tool_name,
        tool_use_id: d.tool_use_id,
        tool_input: d.tool_input ?? {},
        risk_level: d.risk_level ?? 'medium',
        reason: d.reason,
        expires_at: d.expires_at,
      };
    }
  } else if (event.type === 'permission_resolved') {
    const d = event.data as unknown as PermissionResolvedData;
    if (d.approval_id) {
      delete session.pendingApprovals[d.approval_id];
    }
  } else if (event.type === 'usage') {
    const d = event.data as unknown as UsageEventData;
    session.totalInputTokens += Number(d.input_tokens ?? 0);
    session.totalOutputTokens += Number(d.output_tokens ?? 0);
    const cost = turnCost(d, session.runningCostUsd);
    session.totalEstimatedCostUsd += cost.turn;
    session.runningCostUsd = cost.running;
  }
}

interface SessionEventsStore {
  sessions: Record<string, SessionStreamState>;
  ensureSession: (sessionId: string, initialStatus?: SessionStatus) => void;
  onSocketConnected: (sessionId: string, status: SessionStatus) => void;
  onReplayComplete: (sessionId: string, lastSequence: number) => void;
  ingestEvent: (event: SessionEventEnvelope) => boolean;
  hydrateLocalHistory: (sessionId: string, rows: SessionEventEnvelope[]) => void;
  prependEvents: (sessionId: string, events: SessionEventEnvelope[]) => void;
  hydratePendingApprovals: (sessionId: string, approvals: ApprovalOut[]) => void;
  resolveApprovalLocally: (sessionId: string, approvalId: string) => void;
  resetSession: (sessionId: string) => void;
}

export const useSessionEventsStore = create<SessionEventsStore>((set) => ({
  sessions: {},

  ensureSession(sessionId, initialStatus) {
    set((state) => {
      if (state.sessions[sessionId]) return state;
      const next = createEmptySession(sessionId);
      if (initialStatus) next.status = initialStatus;
      return { sessions: { ...state.sessions, [sessionId]: next } };
    });
  },

  onSocketConnected(sessionId, status) {
    set((state) => {
      const existing = state.sessions[sessionId] ?? createEmptySession(sessionId);
      // Drop partial streaming text on connect/reconnect; persisted assistant_message replaces it
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: {
            ...existing,
            status,
            streamingBuffers: {},
            thinkingBuffers: {},
            replayComplete: false,
          },
        },
      };
    });
  },

  onReplayComplete(sessionId, lastSequence) {
    set((state) => {
      const existing = state.sessions[sessionId] ?? createEmptySession(sessionId);
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: {
            ...existing,
            lastSequence: Math.max(existing.lastSequence, lastSequence),
            replayComplete: true,
          },
        },
      };
    });
  },

  ingestEvent(event) {
    let accepted = false;
    set((state) => {
      const sid = event.session_id;
      const existing = state.sessions[sid] ?? createEmptySession(sid);

      // Ephemeral text_delta / thinking_delta (sequence === null)
      if (event.type === 'text_delta' || event.type === 'thinking_delta' || event.ephemeral || event.sequence === null) {
        if (event.type === 'text_delta' || event.type === 'thinking_delta') {
          const d = event.data as unknown as TextDeltaData;
          const key = d.parent_tool_use_id || ROOT_STREAM_KEY;
          const buffers = event.type === 'thinking_delta' ? existing.thinkingBuffers : existing.streamingBuffers;
          const prevText = buffers[key] ?? '';
          const chunk = d.text || (event.data as { thinking?: string }).thinking || '';
          accepted = true;
          return {
            sessions: {
              ...state.sessions,
              [sid]: {
                ...existing,
                ...(event.type === 'thinking_delta'
                  ? { thinkingBuffers: { ...existing.thinkingBuffers, [key]: prevText + chunk } }
                  : { streamingBuffers: { ...existing.streamingBuffers, [key]: prevText + chunk } }),
              },
            },
          };
        }
        return state;
      }

      // Persisted event: de-duplicate by sequence
      if (event.sequence <= existing.lastSequence) {
        return state;
      }

      accepted = true;
      const nextEvents = [...existing.events, event];
      // Guarantee monotonic sequence order if out-of-order arrived
      if (
        nextEvents.length > 1 &&
        (nextEvents[nextEvents.length - 2]?.sequence ?? 0) > event.sequence
      ) {
        nextEvents.sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0));
      }

      const nextBuffers = { ...existing.streamingBuffers };
      const nextThinking = { ...existing.thinkingBuffers };
      let nextStatus = existing.status;
      const nextApprovals = { ...existing.pendingApprovals };
      let nextInitInfo = existing.initInfo;
      let nextInputTokens = existing.totalInputTokens;
      let nextOutputTokens = existing.totalOutputTokens;
      let nextCost = existing.totalEstimatedCostUsd;
      let nextRunningCost = existing.runningCostUsd;

      if (event.type === 'assistant_message') {
        const d = event.data as unknown as AssistantMessageData;
        const key = d.parent_tool_use_id || ROOT_STREAM_KEY;
        delete nextBuffers[key];
      } else if (event.type === 'thinking') {
        const d = event.data as unknown as ThinkingData;
        const key = d.parent_tool_use_id || ROOT_STREAM_KEY;
        delete nextThinking[key];
      } else if (event.type === 'session_status') {
        const d = event.data as unknown as SessionStatusData;
        if (d.status) nextStatus = d.status;
      } else if (event.type === 'system') {
        const d = event.data as unknown as SystemEventData;
        if (d.subtype === 'init') {
          nextInitInfo = {
            model: d.model,
            tools: d.tools,
            permission_mode: d.permission_mode,
          };
        }
      } else if (event.type === 'permission_request') {
        const d = event.data as unknown as PermissionRequestData;
        if (d.approval_id) {
          nextApprovals[d.approval_id] = {
            approval_id: d.approval_id,
            session_id: sid,
            tool_name: d.tool_name,
            tool_use_id: d.tool_use_id,
            tool_input: d.tool_input ?? {},
            risk_level: d.risk_level ?? 'medium',
            reason: d.reason,
            expires_at: d.expires_at,
          };
        }
      } else if (event.type === 'permission_resolved') {
        const d = event.data as unknown as PermissionResolvedData;
        if (d.approval_id) {
          delete nextApprovals[d.approval_id];
        }
      } else if (event.type === 'usage') {
        const d = event.data as unknown as UsageEventData;
        nextInputTokens += Number(d.input_tokens ?? 0);
        nextOutputTokens += Number(d.output_tokens ?? 0);
        const cost = turnCost(d, nextRunningCost);
        nextCost += cost.turn;
        nextRunningCost = cost.running;
      }

      return {
        sessions: {
          ...state.sessions,
          [sid]: {
            ...existing,
            events: nextEvents,
            lastSequence: Math.max(existing.lastSequence, event.sequence),
            streamingBuffers: nextBuffers,
            thinkingBuffers: nextThinking,
            status: nextStatus,
            pendingApprovals: nextApprovals,
            initInfo: nextInitInfo,
            totalInputTokens: nextInputTokens,
            totalOutputTokens: nextOutputTokens,
            totalEstimatedCostUsd: nextCost,
            runningCostUsd: nextRunningCost,
          },
        },
      };
    });
    return accepted;
  },

  hydrateLocalHistory(sessionId, rows) {
    set((state) => {
      const live = state.sessions[sessionId] ?? createEmptySession(sessionId);
      const cursor = live.localHistorySequence ?? 0;
      const saved = rows.filter((row) => row.session_id === sessionId && (row.sequence ?? 0) > cursor);
      if (live.localHistorySequence !== undefined && !saved.length) return state;

      // IPC may have delivered part of this turn while the history request was
      // in flight. Its temporary sequence numbers are unrelated to REST's.
      const merged = createEmptySession(sessionId);
      const acknowledged = new Set<string>();
      for (const event of live.events) {
        if ((event.sequence ?? 0) <= cursor) applyPersistedEvent(merged, event);
      }
      for (const row of saved) {
        acknowledged.add(row.event_id);
        const clientId = row.data.client_event_id;
        if (typeof clientId === 'string') acknowledged.add(clientId);
        applyPersistedEvent(merged, row);
      }
      merged.localHistorySequence = merged.lastSequence;
      // Uploads are ordered. Only the tail after the last acknowledged event is
      // still pending, including desktop-only approval prompts and status changes.
      const lastSaved = live.events.findLastIndex(
        (event) => (event.sequence ?? 0) <= cursor || acknowledged.has(event.event_id),
      );
      for (const event of live.events.slice(lastSaved + 1)) {
        applyPersistedEvent(merged, { ...event, sequence: merged.lastSequence + 1 });
      }
      merged.status ??= live.status;
      if (merged.status !== 'COMPLETED' && merged.status !== 'FAILED' && merged.status !== 'STOPPED') {
        merged.streamingBuffers = live.streamingBuffers;
        merged.thinkingBuffers = live.thinkingBuffers;
      }
      merged.replayComplete = true;
      return { sessions: { ...state.sessions, [sessionId]: merged } };
    });
  },

  prependEvents(sessionId, events) {
    set((state) => {
      const existing = state.sessions[sessionId] ?? createEmptySession(sessionId);
      const seen = new Set(existing.events.map((event) => event.sequence));
      const older = events.filter(
        (event) => event.sequence !== null && !seen.has(event.sequence) && event.sequence < (existing.events[0]?.sequence ?? Number.POSITIVE_INFINITY),
      );
      if (older.length === 0) return state;
      const merged = [...older, ...existing.events].sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0));
      const rebuilt = createEmptySession(sessionId);
      rebuilt.status = existing.status;
      rebuilt.replayComplete = existing.replayComplete;
      rebuilt.streamingBuffers = existing.streamingBuffers;
      rebuilt.thinkingBuffers = existing.thinkingBuffers;
      rebuilt.lastSequence = existing.lastSequence;
      rebuilt.localHistorySequence = existing.localHistorySequence;
      for (const event of merged) {
        applyPersistedEvent(rebuilt, event);
      }
      rebuilt.lastSequence = Math.max(existing.lastSequence, rebuilt.lastSequence);
      return { sessions: { ...state.sessions, [sessionId]: rebuilt } };
    });
  },

  hydratePendingApprovals(sessionId, approvals) {
    set((state) => {
      const existing = state.sessions[sessionId] ?? createEmptySession(sessionId);
      const nextApprovals = { ...existing.pendingApprovals };
      for (const a of approvals) {
        if (a.status === 'PENDING') {
          nextApprovals[a.id] = {
            approval_id: a.id,
            session_id: a.session_id,
            tool_name: a.tool_name,
            tool_use_id: a.tool_use_id,
            tool_input: a.tool_input ?? {},
            risk_level: a.risk_level,
            reason: a.reason,
            expires_at: a.expires_at,
          };
        } else {
          delete nextApprovals[a.id];
        }
      }
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: { ...existing, pendingApprovals: nextApprovals },
        },
      };
    });
  },

  resolveApprovalLocally(sessionId, approvalId) {
    set((state) => {
      const existing = state.sessions[sessionId];
      if (!existing) return state;
      const nextApprovals = { ...existing.pendingApprovals };
      delete nextApprovals[approvalId];
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: { ...existing, pendingApprovals: nextApprovals },
        },
      };
    });
  },

  resetSession(sessionId) {
    set((state) => {
      const next = { ...state.sessions };
      delete next[sessionId];
      return { sessions: next };
    });
  },
}));

// ---- Derived timeline items (merges tool_call + tool_status + tool_result & nests sub-agents) ----

export interface MergedToolItem {
  kind: 'tool';
  key: string;
  tool_use_id: string;
  name: string;
  input: Record<string, unknown>;
  status: 'running' | 'completed' | 'failed';
  result?: string;
  isError?: boolean;
  createdAt: string;
  parentToolUseId?: string | null;
  children: TimelineItem[];
}

export interface EventTimelineItem {
  kind: 'event';
  key: string;
  event: SessionEventEnvelope;
}

export interface StreamingTimelineItem {
  kind: 'streaming';
  key: string;
  text: string;
  parentToolUseId?: string | null;
}

export interface ThinkingTimelineItem {
  kind: 'thinking';
  key: string;
  text: string;
  live: boolean;
  parentToolUseId?: string | null;
}

export type TimelineItem = MergedToolItem | EventTimelineItem | StreamingTimelineItem | ThinkingTimelineItem;

const HIDDEN_SYSTEM_SUBTYPES = new Set(['status', 'thinking_tokens']);
const RETRY_SYSTEM_SUBTYPES = new Set(['api_error', 'api_retry']);

function systemSubtype(event: SessionEventEnvelope): string {
  return String((event.data as { subtype?: string }).subtype ?? '');
}

function isRetryEvent(event: SessionEventEnvelope): boolean {
  return event.type === 'system' && RETRY_SYSTEM_SUBTYPES.has(systemSubtype(event));
}

function turnRecoveredAfter(events: SessionEventEnvelope[], index: number): boolean {
  for (let i = index + 1; i < events.length; i += 1) {
    const event = events[i]!;
    if (
      event.type === 'assistant_message' ||
      event.type === 'tool_call' ||
      event.type === 'thinking' ||
      event.type === 'tool_result'
    ) {
      return true;
    }
    if (event.type === 'session_completed' && !(event.data as { is_error?: boolean }).is_error) {
      return true;
    }
    if (event.type === 'session_status' && String((event.data as { status?: string }).status ?? '') === 'COMPLETED') {
      return true;
    }
  }
  return false;
}

function visibleRetryIds(events: SessionEventEnvelope[]): Set<string> {
  let lastRetry = -1;
  for (let i = 0; i < events.length; i += 1) {
    if (isRetryEvent(events[i]!)) lastRetry = i;
  }
  if (lastRetry < 0 || turnRecoveredAfter(events, lastRetry)) return new Set();
  return new Set([events[lastRetry]!.event_id]);
}

export function buildTimeline(
  events: SessionEventEnvelope[],
  streamingBuffers: Record<string, string>,
  thinkingBuffers: Record<string, string> = {},
): TimelineItem[] {
  const rootItems: TimelineItem[] = [];
  const toolMap = new Map<string, MergedToolItem>();
  const retryIds = visibleRetryIds(events);
  let sawInit = false;

  const appendToTarget = (item: TimelineItem, parentId?: string | null) => {
    if (parentId && toolMap.has(parentId)) {
      toolMap.get(parentId)!.children.push(item);
    } else {
      rootItems.push(item);
    }
  };

  for (const ev of events) {
    if (ev.type === 'tool_call') {
      const d = ev.data as unknown as ToolCallData;
      const existing = toolMap.get(d.tool_use_id);
      if (existing) {
        existing.name = d.name || existing.name;
        existing.input = d.input ?? existing.input;
      } else {
        const toolItem: MergedToolItem = {
          kind: 'tool',
          key: `tool-${d.tool_use_id}`,
          tool_use_id: d.tool_use_id,
          name: d.name,
          input: d.input ?? {},
          status: 'running',
          createdAt: ev.created_at,
          parentToolUseId: d.parent_tool_use_id,
          children: [],
        };
        toolMap.set(d.tool_use_id, toolItem);
        appendToTarget(toolItem, d.parent_tool_use_id);
      }
      continue;
    }

    if (ev.type === 'tool_status') {
      const d = ev.data as unknown as ToolStatusData;
      const toolItem = toolMap.get(d.tool_use_id);
      if (toolItem) {
        toolItem.status = d.status;
      }
      continue;
    }

    if (ev.type === 'tool_result') {
      const d = ev.data as unknown as ToolResultData;
      let toolItem = toolMap.get(d.tool_use_id);
      if (!toolItem) {
        toolItem = {
          kind: 'tool',
          key: `tool-${d.tool_use_id}`,
          tool_use_id: d.tool_use_id,
          name: d.name ?? 'Tool',
          input: {},
          status: d.is_error ? 'failed' : 'completed',
          createdAt: ev.created_at,
          parentToolUseId: d.parent_tool_use_id,
          children: [],
        };
        toolMap.set(d.tool_use_id, toolItem);
        appendToTarget(toolItem, d.parent_tool_use_id);
      }
      toolItem.result = d.content;
      toolItem.isError = Boolean(d.is_error);
      if (d.is_error) {
        toolItem.status = 'failed';
      } else if (toolItem.status === 'running') {
        toolItem.status = 'completed';
      }
      continue;
    }

    // Hide file_changed from cluttering chat (it triggers editor refresh); keep all others
    if (ev.type === 'file_changed') continue;
    if (ev.type === 'system') {
      const subtype = systemSubtype(ev);
      if (HIDDEN_SYSTEM_SUBTYPES.has(subtype)) continue;
      if (RETRY_SYSTEM_SUBTYPES.has(subtype) && !retryIds.has(ev.event_id)) continue;
      if (subtype === 'init') {
        if (sawInit) continue;
        sawInit = true;
      }
    }

    const parentId = (ev.data as { parent_tool_use_id?: string | null }).parent_tool_use_id;
    if (ev.type === 'thinking') {
      const data = ev.data as { text?: string; thinking?: string };
      const text = String(data.text || data.thinking || '').trim();
      if (!text) continue;
      appendToTarget(
        { kind: 'thinking', key: ev.event_id, text, live: false, parentToolUseId: parentId },
        parentId,
      );
      continue;
    }
    appendToTarget({ kind: 'event', key: ev.event_id, event: ev }, parentId);
  }

  for (const [key, text] of Object.entries(thinkingBuffers)) {
    if (!text) continue;
    const parentId = key === ROOT_STREAM_KEY ? null : key;
    appendToTarget(
      { kind: 'thinking', key: `thinking-${key}`, text, live: true, parentToolUseId: parentId },
      parentId,
    );
  }

  for (const [key, text] of Object.entries(streamingBuffers)) {
    if (!text) continue;
    const parentId = key === ROOT_STREAM_KEY ? null : key;
    appendToTarget(
      { kind: 'streaming', key: `stream-${key}`, text, parentToolUseId: parentId },
      parentId,
    );
  }

  return rootItems;
}
