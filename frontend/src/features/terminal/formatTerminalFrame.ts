import { formatDurationMs } from '@/lib/utils';
import type { TerminalServerFrame } from '@/realtime/types';

export function formatTerminalFrameForXterm(frame: TerminalServerFrame): {
  text: string;
  plainLog?: string;
} {
  switch (frame.type) {
    case 'ready':
      return {
        text: `\x1b[36m[ready]\x1b[0m cwd=${frame.data.cwd} · one command at a time (pipes, && and redirection are not supported)\r\n`,
        plainLog: `Ready in ${frame.data.cwd}`,
      };
    case 'started':
      return {
        text: `\r\n\x1b[34m$ ${frame.command}\x1b[0m\x1b[90m (pid ${frame.pid ?? '—'})\x1b[0m\r\n`,
        plainLog: `$ ${frame.command}`,
      };
    case 'output':
      return {
        text: frame.data.replace(/\r?\n/g, '\r\n'),
        plainLog: frame.data,
      };
    case 'output_truncated':
      return {
        text: `\r\n\x1b[33m[output truncated at ${frame.limit_bytes} bytes]\x1b[0m\r\n`,
        plainLog: `Output truncated at ${frame.limit_bytes} bytes`,
      };
    case 'exit': {
      const color = frame.exit_code === 0 ? '\x1b[32m' : '\x1b[31m';
      const dur = frame.duration_ms != null ? ` in ${formatDurationMs(frame.duration_ms)}` : '';
      const timedOut = frame.timed_out ? ' (TIMED OUT)' : '';
      return {
        text: `${color}[exit ${frame.exit_code}${timedOut}${dur}]\x1b[0m\r\n`,
        plainLog: `exit ${frame.exit_code}${timedOut}${dur}`,
      };
    }
    case 'killed':
      return {
        text: `\x1b[33m[process killed]\x1b[0m\r\n`,
        plainLog: 'process killed',
      };
    case 'error':
      return {
        text: `\x1b[31m[error ${frame.code}] ${frame.message}\x1b[0m\r\n`,
        plainLog: `[${frame.code}] ${frame.message}`,
      };
    case 'ws.error':
      return {
        text: `\x1b[31m[error ${frame.data.code}] ${frame.data.message}\x1b[0m\r\n`,
        plainLog: `[${frame.data.code}] ${frame.data.message}`,
      };
    case 'pong':
      return { text: '' };
  }
}
