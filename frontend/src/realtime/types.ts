import type { PcRequestFrame } from '@/platform/desktop';
import type { ApprovalStatus, SessionStatus } from '@/api/types';

// ---- Agent Event Envelopes (server -> client) ----

export type RiskLevel = 'low' | 'medium' | 'high' | 'critical';

export interface MessageAttachment {
  path: string;
  name: string;
  size: number;
}

export interface UserMessageData {
  content: string;
  command_id?: string;
  attachments?: MessageAttachment[];
}

export interface SessionStatusData {
  status: SessionStatus;
  previous?: SessionStatus;
  resumed?: boolean;
  reason?: string;
}

export interface SystemEventData {
  subtype: string;
  model?: string;
  tools?: string[];
  permission_mode?: string;
  threshold?: string | number;
  message?: string;
  [key: string]: unknown;
}

export interface TextDeltaData {
  text: string;
  index?: number;
  parent_tool_use_id?: string | null;
}

export interface AssistantMessageData {
  content: string;
  message_id?: string;
  model?: string;
  parent_tool_use_id?: string | null;
}

export interface ThinkingData {
  text: string;
  parent_tool_use_id?: string | null;
}

export interface ToolCallData {
  tool_use_id: string;
  name: string;
  input: Record<string, unknown>;
  parent_tool_use_id?: string | null;
}

export interface ToolStatusData {
  tool_use_id: string;
  name?: string;
  status: 'running' | 'completed' | 'failed';
  parent_tool_use_id?: string | null;
}

export interface ToolResultData {
  tool_use_id: string;
  name?: string;
  is_error?: boolean;
  content: string;
  parent_tool_use_id?: string | null;
}

export interface PermissionRequestData {
  approval_id: string;
  tool_name: string;
  tool_use_id?: string | null;
  tool_input: Record<string, unknown>;
  risk_level: RiskLevel | string;
  reason?: string | null;
  expires_at: string;
}

export interface PermissionResolvedData {
  approval_id: string;
  status: ApprovalStatus | string;
  decided_by?: string | null;
}

export interface FileChangedData {
  path: string;
  tool?: string;
  change: 'created' | 'modified' | string;
}

export interface UsageEventData {
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens?: number;
  cache_creation_tokens?: number;
  estimated_cost_usd: string | number;
  cost_source?: string;
  /** 'turn' when the cost covers this turn only. Older events hold the chat's total so far. */
  cost_scope?: string;
  models?: string[] | Record<string, unknown>;
}

export interface SessionCompletedData {
  subtype?: string;
  is_error?: boolean;
  num_turns?: number;
  duration_ms?: number;
  stop_reason?: string | null;
  result?: string | null;
  estimated_cost_usd?: string | number;
  permission_denials?: unknown[];
  errors?: string[];
}

export interface ErrorEventData {
  code: string;
  message: string;
  details?: unknown;
}

export type AgentEventType =
  | 'user_message'
  | 'session_status'
  | 'system'
  | 'text_delta'
  | 'thinking_delta'
  | 'assistant_message'
  | 'thinking'
  | 'tool_call'
  | 'tool_status'
  | 'tool_result'
  | 'permission_request'
  | 'permission_resolved'
  | 'file_changed'
  | 'usage'
  | 'session_completed'
  | 'error';

export interface SessionEventEnvelope<T extends Record<string, unknown> = Record<string, unknown>> {
  event_id: string;
  session_id: string;
  sequence: number | null;
  type: AgentEventType | string;
  data: T;
  created_at: string;
  ephemeral?: boolean;
}

// ---- Agent WebSocket Control Frames (server -> client) ----

export type AgentControlFrame =
  | {
      type: 'ws.connected';
      data: { session_id: string; status: SessionStatus; after_sequence: number };
    }
  | { type: 'ws.replay_complete'; data: { last_sequence: number } }
  | {
      type: 'ws.ack';
      data: { for: string; command_id?: string; approval_id?: string; status?: string };
    }
  | { type: 'ws.error'; data: { code: string; message: string; details?: unknown; for?: string } }
  | { type: 'ws.pong'; data: Record<string, never> }
  // Desktop app only: a request for something on this computer.
  | { type: 'pc.request'; data: PcRequestFrame };

export type AgentServerFrame = AgentControlFrame | SessionEventEnvelope;

// ---- Agent WebSocket Client Frames (client -> server) ----

export type AgentClientFrame =
  | { type: 'user_message'; content: string }
  | {
      type: 'approval_decision';
      approval_id: string;
      decision: 'approve' | 'deny';
      message?: string;
    }
  | { type: 'interrupt' }
  | { type: 'stop' }
  | { type: 'ping' }
  | { type: 'pc_result'; request_id: string; ok: boolean; text: string };

// ---- Terminal WebSocket Frames ----

export type TerminalClientFrame =
  | { type: 'exec'; command: string; timeout?: number }
  | { type: 'input'; data: string }
  | { type: 'eof' }
  | { type: 'kill' }
  | { type: 'ping' };

export type TerminalServerFrame =
  | { type: 'ready'; data: { cwd: string; allowed_programs: string[] } }
  | { type: 'started'; process_id: string; pid?: number; command: string }
  | { type: 'output'; data: string }
  | { type: 'output_truncated'; limit_bytes: number }
  | {
      type: 'exit';
      process_id?: string;
      exit_code: number;
      timed_out?: boolean;
      duration_ms?: number;
    }
  | { type: 'killed' }
  | { type: 'pong' }
  | { type: 'error'; code: string; message: string }
  | { type: 'ws.error'; data: { code: string; message: string } };
