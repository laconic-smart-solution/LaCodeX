import { ensureFreshAccessToken, refreshSession } from '@/auth/refresh';
import type { SocketConnectionState } from '@/stores/ui';
import { buildWsUrl, type WebSocketFactory, type WebSocketLike } from './agentSocket';
import type { TerminalClientFrame, TerminalServerFrame } from './types';

export interface TerminalSocketCallbacks {
  onStateChange?: (state: SocketConnectionState) => void;
  onFrame: (frame: TerminalServerFrame) => void;
  onUnauthorized?: () => void;
  onFatalClose?: (code: number, reason: string) => void;
}

export interface TerminalSocketOptions {
  sessionId: string;
  callbacks: TerminalSocketCallbacks;
  wsFactory?: WebSocketFactory;
  pingIntervalMs?: number;
}

const FATAL_CLOSE_CODES = new Set([4401, 4403, 4404]);
const WS_OPEN = 1;

export class TerminalSocket {
  private readonly sessionId: string;
  private readonly callbacks: TerminalSocketCallbacks;
  private readonly wsFactory: WebSocketFactory;
  private readonly pingIntervalMs: number;

  private ws: WebSocketLike | null = null;
  private state: SocketConnectionState = 'disconnected';
  private closedByClient = false;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private refreshedAfterUnauthorized = false;

  constructor(options: TerminalSocketOptions) {
    this.sessionId = options.sessionId;
    this.callbacks = options.callbacks;
    this.wsFactory = options.wsFactory ?? ((url) => new WebSocket(url));
    this.pingIntervalMs = options.pingIntervalMs ?? 25_000;
  }

  connect(): void {
    this.closedByClient = false;
    this.clearReconnectTimer();
    this.openSocket();
  }

  send(frame: TerminalClientFrame): boolean {
    if (!this.ws || this.ws.readyState !== WS_OPEN) return false;
    this.ws.send(JSON.stringify(frame));
    return true;
  }

  exec(command: string, timeout?: number): boolean {
    return this.send({ type: 'exec', command, timeout });
  }

  sendInput(data: string): boolean {
    return this.send({ type: 'input', data });
  }

  sendEof(): boolean {
    return this.send({ type: 'eof' });
  }

  kill(): boolean {
    return this.send({ type: 'kill' });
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
    const url = buildWsUrl(`/terminal/${this.sessionId}`);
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
      if (this.ws !== socket || typeof ev.data !== 'string') return;
      try {
        const frame = JSON.parse(ev.data) as TerminalServerFrame;
        this.callbacks.onFrame(frame);
      } catch {
        // ignore malformed frame
      }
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
    const delay = Math.min(10_000, 500 * 2 ** this.reconnectAttempts);
    this.reconnectAttempts += 1;
    this.clearReconnectTimer();
    this.reconnectTimer = setTimeout(() => {
      if (!this.closedByClient) this.openSocket();
    }, delay);
  }
}
