import { ensureFreshAccessToken, refreshSession } from '@/auth/refresh';
import { getAccessToken, usesBearerToken } from '@/auth/tokenStorage';
import type { SocketConnectionState } from '@/stores/ui';
import type { AgentClientFrame, AgentServerFrame, SessionEventEnvelope } from './types';
import { getDesktop, type PcRequestFrame } from '@/platform/desktop';

export interface WebSocketLike {
  readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((ev: Event) => void) | null;
  onmessage: ((ev: MessageEvent) => void) | null;
  onerror: ((ev: Event) => void) | null;
  onclose: ((ev: CloseEvent) => void) | null;
}

export type WebSocketFactory = (url: string) => WebSocketLike;

export interface AgentSocketCallbacks {
  getLastSequence: () => number;
  onStateChange?: (state: SocketConnectionState) => void;
  onConnected?: (info: { session_id: string; status: string; after_sequence: number }) => void;
  onReplayComplete?: (lastSequence: number) => void;
  onEvent?: (event: SessionEventEnvelope) => void;
  onAck?: (ack: { for: string; command_id?: string; approval_id?: string; status?: string }) => void;
  onWsError?: (err: { code: string; message: string; details?: unknown; for?: string }) => void;
  onUnauthorized?: () => void;
  onFatalClose?: (code: number, reason: string) => void;
}

export interface AgentSocketOptions {
  sessionId: string;
  callbacks: AgentSocketCallbacks;
  wsFactory?: WebSocketFactory;
  pingIntervalMs?: number;
  baseBackoffMs?: number;
  maxBackoffMs?: number;
  /** When reconnecting from sequence 0, ask the server for only the latest events. */
  tail?: number;
}

const FATAL_CLOSE_CODES = new Set([4401, 4403, 4404]);
const WS_OPEN = 1;

export function buildWsUrl(path: string, params?: Record<string, string | number | undefined>): string {
  // The desktop app is not served by the API server, so sockets go to it directly.
  const base = new URL(getDesktop()?.serverUrl ?? window.location.origin);
  const protocol = base.protocol === 'https:' ? 'wss:' : 'ws:';
  const prefix = base.pathname.replace(/\/+$/, '');
  const url = new URL(`${protocol}//${base.host}${prefix}/api/v1${path}`);
  if (usesBearerToken()) {
    const token = getAccessToken();
    if (token) url.searchParams.set('access_token', token);
  }
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined) url.searchParams.set(k, String(v));
    }
  }
  return url.toString();
}

export class AgentSocket {
  private readonly sessionId: string;
  private readonly callbacks: AgentSocketCallbacks;
  private readonly wsFactory: WebSocketFactory;
  private readonly pingIntervalMs: number;
  private readonly baseBackoffMs: number;
  private readonly maxBackoffMs: number;
  private readonly tail: number;

  private ws: WebSocketLike | null = null;
  private state: SocketConnectionState = 'disconnected';
  private closedByClient = false;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private refreshedAfterUnauthorized = false;

  constructor(options: AgentSocketOptions) {
    this.sessionId = options.sessionId;
    this.callbacks = options.callbacks;
    this.wsFactory = options.wsFactory ?? ((url) => new WebSocket(url));
    this.pingIntervalMs = options.pingIntervalMs ?? 25_000;
    this.baseBackoffMs = options.baseBackoffMs ?? 500;
    this.maxBackoffMs = options.maxBackoffMs ?? 10_000;
    this.tail = options.tail ?? 0;
  }

  getState(): SocketConnectionState {
    return this.state;
  }

  isOpen(): boolean {
    return this.ws !== null && this.ws.readyState === WS_OPEN;
  }

  connect(): void {
    this.closedByClient = false;
    this.clearReconnectTimer();
    this.openSocket();
  }

  send(frame: AgentClientFrame): boolean {
    if (!this.ws || this.ws.readyState !== WS_OPEN) return false;
    this.ws.send(JSON.stringify(frame));
    return true;
  }

  close(): void {
    this.closedByClient = true;
    this.clearReconnectTimer();
    this.stopPing();
    if (this.ws) {
      this.ws.onopen = null;
      this.ws.onmessage = null;
      this.ws.onerror = null;
      this.ws.onclose = null;
      try {
        this.ws.close(1000, 'Client closing');
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.setState('disconnected');
  }

  private setState(next: SocketConnectionState): void {
    if (this.state === next) return;
    this.state = next;
    this.callbacks.onStateChange?.(next);
  }

  private openSocket(): void {
    this.setState(this.reconnectAttempts > 0 ? 'reconnecting' : 'connecting');
    void ensureFreshAccessToken().finally(() => {
      if (!this.closedByClient) this.openSocketNow();
    });
  }

  private openSocketNow(): void {
    const afterSequence = this.callbacks.getLastSequence();
    const url = buildWsUrl(`/agent/${this.sessionId}`, {
      after_sequence: afterSequence,
      tail: afterSequence === 0 && this.tail > 0 ? this.tail : undefined,
      // Tells the server this window can reach files on the computer.
      bridge: getDesktop()?.pc ? 1 : undefined,
    });

    let socket: WebSocketLike;
    try {
      socket = this.wsFactory(url);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws = socket;

    socket.onopen = () => {
      if (this.ws !== socket) return;
      this.reconnectAttempts = 0;
      this.refreshedAfterUnauthorized = false;
      this.setState('connected');
      this.startPing();
    };

    socket.onmessage = (ev) => {
      if (this.ws !== socket) return;
      if (typeof ev.data !== 'string') return;
      let frame: AgentServerFrame;
      try {
        frame = JSON.parse(ev.data) as AgentServerFrame;
      } catch {
        return;
      }
      this.handleFrame(frame);
    };

    socket.onerror = () => {
      if (this.ws !== socket) return;
      this.setState('error');
    };

    socket.onclose = (ev) => {
      if (this.ws !== socket) return;
      this.ws = null;
      this.stopPing();
      if (this.closedByClient) {
        this.setState('disconnected');
        return;
      }
      if (FATAL_CLOSE_CODES.has(ev.code)) {
        this.setState('error');
        if (ev.code === 4401) {
          if (!this.refreshedAfterUnauthorized) {
            this.refreshedAfterUnauthorized = true;
            void refreshSession().then((renewed) => {
              if (renewed && !this.closedByClient) this.openSocket();
              else this.callbacks.onUnauthorized?.();
            });
            return;
          }
          this.callbacks.onUnauthorized?.();
        } else {
          this.callbacks.onFatalClose?.(ev.code, ev.reason || `Closed (${ev.code})`);
        }
        return;
      }
      this.scheduleReconnect();
    };
  }

  private handleFrame(frame: AgentServerFrame): void {
    if (frame.type === 'ws.connected' && 'data' in frame) {
      const d = frame.data as { session_id: string; status: string; after_sequence: number };
      this.callbacks.onConnected?.(d);
      return;
    }
    if (frame.type === 'ws.replay_complete' && 'data' in frame) {
      const d = frame.data as { last_sequence: number };
      this.callbacks.onReplayComplete?.(d.last_sequence);
      return;
    }
    if (frame.type === 'ws.ack' && 'data' in frame) {
      this.callbacks.onAck?.(
        frame.data as { for: string; command_id?: string; approval_id?: string; status?: string },
      );
      return;
    }
    if (frame.type === 'ws.error' && 'data' in frame) {
      this.callbacks.onWsError?.(
        frame.data as { code: string; message: string; details?: unknown; for?: string },
      );
      return;
    }
    if (frame.type === 'ws.pong') {
      return;
    }
    if (frame.type === 'pc.request' && 'data' in frame) {
      void this.answerPcRequest(frame.data as PcRequestFrame);
      return;
    }
    if ('event_id' in frame) {
      this.callbacks.onEvent?.(frame);
    }
  }

  private async answerPcRequest(request: PcRequestFrame): Promise<void> {
    const pc = getDesktop()?.pc;
    if (!pc) return;
    const socket = this.ws;
    const reply = await pc
      .request({
        sessionId: this.sessionId,
        op: request.op,
        args: request.args,
        timeoutSeconds: request.timeout_seconds,
      })
      .catch(() => ({ ok: false as const, error: 'The desktop app could not do that' }));
    // The server only accepts the answer on the connection it asked.
    if (this.ws !== socket) return;
    this.send({
      type: 'pc_result',
      request_id: request.request_id,
      ok: reply.ok,
      text: reply.ok ? reply.result : reply.error,
    });
  }

  private startPing(): void {
    this.stopPing();
    this.pingTimer = setInterval(() => {
      this.send({ type: 'ping' });
    }, this.pingIntervalMs);
  }

  private stopPing(): void {
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private scheduleReconnect(): void {
    if (this.closedByClient) return;
    this.setState('reconnecting');
    const exp = Math.min(this.maxBackoffMs, this.baseBackoffMs * 2 ** this.reconnectAttempts);
    const jitter = Math.random() * exp * 0.25;
    const delay = Math.round(exp + jitter);
    this.reconnectAttempts += 1;
    this.clearReconnectTimer();
    this.reconnectTimer = setTimeout(() => {
      if (!this.closedByClient) {
        this.openSocket();
      }
    }, delay);
  }
}
