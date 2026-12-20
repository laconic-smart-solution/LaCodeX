import { describe, expect, it, vi } from 'vitest';
import { formatTerminalFrameForXterm } from '@/features/terminal/formatTerminalFrame';
import type { WebSocketLike } from '@/realtime/agentSocket';
import { TerminalSocket } from '@/realtime/terminalSocket';
import type { TerminalServerFrame } from '@/realtime/types';

describe('Terminal frame formatting & TerminalSocket', () => {
  it('formats ready, started, output, exit, and blocked command error frames', () => {
    const ready = formatTerminalFrameForXterm({
      type: 'ready',
      data: { cwd: 'demo-proj', allowed_programs: ['python', 'pytest', 'git'] },
    });
    expect(ready.text).toContain('demo-proj');
    expect(ready.text).toContain('one command at a time');

    const started = formatTerminalFrameForXterm({
      type: 'started',
      process_id: 'p1',
      pid: 4242,
      command: 'python --version',
    });
    expect(started.text).toContain('python --version');

    const out = formatTerminalFrameForXterm({ type: 'output', data: 'Python 3.14.2\n' });
    expect(out.text).toBe('Python 3.14.2\r\n');

    const exit = formatTerminalFrameForXterm({
      type: 'exit',
      exit_code: 0,
      duration_ms: 120,
    });
    expect(exit.text).toContain('exit 0');

    const err = formatTerminalFrameForXterm({
      type: 'error',
      code: 'COMMAND_BLOCKED',
      message: 'Command denied by policy',
    });
    expect(err.text).toContain('\x1b[31m');
    expect(err.text).toContain('COMMAND_BLOCKED');
  });

  it('sends exec/input/eof/kill frames and stops reconnecting on 4403', async () => {
    const sent: string[] = [];
    let mockWs: WebSocketLike | null = null;
    const onFrame = vi.fn<(f: TerminalServerFrame) => void>();
    const onFatalClose = vi.fn();

    const sock = new TerminalSocket({
      sessionId: 'sess-term-1',
      callbacks: { onFrame, onFatalClose },
      wsFactory: () => {
        mockWs = {
          readyState: 1,
          send: (d) => sent.push(d),
          close: () => {},
          onopen: null,
          onmessage: null,
          onerror: null,
          onclose: null,
        };
        return mockWs;
      },
    });

    sock.connect();
    await vi.waitFor(() => expect(mockWs).not.toBeNull());
    mockWs!.onopen?.(new Event('open'));

    sock.exec('python --version', 60);
    sock.sendInput('y\n');
    sock.sendEof();
    sock.kill();

    expect(sent.map((s) => JSON.parse(s))).toEqual([
      { type: 'exec', command: 'python --version', timeout: 60 },
      { type: 'input', data: 'y\n' },
      { type: 'eof' },
      { type: 'kill' },
    ]);

    mockWs!.onmessage?.(
      new MessageEvent('message', {
        data: JSON.stringify({ type: 'error', code: 'COMMAND_NOT_ALLOWED', message: 'Not allowed' }),
      }),
    );
    expect(onFrame).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'error', code: 'COMMAND_NOT_ALLOWED' }),
    );

    mockWs!.onclose?.(new CloseEvent('close', { code: 4403, reason: 'Forbidden' }));
    expect(onFatalClose).toHaveBeenCalledWith(4403, 'Forbidden');
    sock.close();
  });
});
