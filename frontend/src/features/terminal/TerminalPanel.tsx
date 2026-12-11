import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import { CornerDownLeft, Info, Play, Square, Terminal as TerminalIcon, Trash2 } from 'lucide-react';
import { type FormEvent, type KeyboardEvent, useEffect, useRef, useState } from 'react';
import { useAuth } from '@/auth/AuthProvider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { TerminalSocket } from '@/realtime/terminalSocket';
import { useUiStore } from '@/stores/ui';
import { formatTerminalFrameForXterm } from './formatTerminalFrame';

export interface TerminalPanelProps {
  sessionId: string | null;
  onCreateSession?: () => void;
}

export function TerminalPanel({ sessionId, onCreateSession }: TerminalPanelProps) {
  const { logout } = useAuth();
  const setSocketState = useUiStore((s) => s.setSocketState);
  const removeSocketState = useUiStore((s) => s.removeSocketState);

  const containerRef = useRef<HTMLDivElement>(null);
  const xtermRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const socketRef = useRef<TerminalSocket | null>(null);

  const [cwd, setCwd] = useState<string>('');
  const [allowedPrograms, setAllowedPrograms] = useState<string[]>([]);
  const [runningCmd, setRunningCmd] = useState<string | null>(null);
  const [lastError, setLastError] = useState<{ code: string; message: string } | null>(null);
  const [recentOutput, setRecentOutput] = useState<string[]>([]);
  const [commandInput, setCommandInput] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState<number>(-1);
  const [connected, setConnected] = useState(false);

  // Mount xterm.js
  useEffect(() => {
    if (!sessionId || !containerRef.current) return;
    const term = new Terminal({
      cursorBlink: false,
      disableStdin: true,
      convertEol: true,
      fontSize: 12,
      fontFamily: '"JetBrains Mono Variable", "JetBrains Mono", "Cascadia Code", ui-monospace, monospace',
      theme: {
        background: '#0b0c10',
        foreground: '#e6e9ff',
        cursor: '#67e3f9',
        selectionBackground: '#7c5cff55',
        red: '#fb4d6d',
        green: '#34d399',
        yellow: '#fbbf24',
        blue: '#8fb8ff',
        magenta: '#b4a5ff',
        cyan: '#67e3f9',
      },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(containerRef.current);
    try {
      fit.fit();
    } catch {
      // ignore initial fit if zero-sized
    }
    xtermRef.current = term;
    fitRef.current = fit;

    const ro = new ResizeObserver(() => {
      try {
        fit.fit();
      } catch {
        // ignore
      }
    });
    ro.observe(containerRef.current);

    return () => {
      ro.disconnect();
      term.dispose();
      xtermRef.current = null;
      fitRef.current = null;
    };
  }, [sessionId]);

  // Connect TerminalSocket
  useEffect(() => {
    if (!sessionId) return;
    const socketKey = `terminal:${sessionId}`;

    const sock = new TerminalSocket({
      sessionId,
      callbacks: {
        onStateChange: (st) => {
          setSocketState(socketKey, st);
          setConnected(st === 'connected');
          if (st === 'connected') {
            setLastError(null);
            setRunningCmd(null);
          }
        },
        onFrame: (frame) => {
          const formatted = formatTerminalFrameForXterm(frame);
          if (formatted.text) {
            xtermRef.current?.write(formatted.text);
          }
          if (formatted.plainLog) {
            setRecentOutput((prev) => [...prev.slice(-40), formatted.plainLog!]);
          }
          if (frame.type === 'ready') {
            setCwd(frame.data.cwd);
            setAllowedPrograms(frame.data.allowed_programs);
          } else if (frame.type === 'started') {
            setRunningCmd(frame.command);
            setLastError(null);
          } else if (frame.type === 'exit' || frame.type === 'killed') {
            setRunningCmd(null);
          } else if (frame.type === 'error') {
            setLastError({ code: frame.code, message: frame.message });
          } else if (frame.type === 'ws.error') {
            setLastError({ code: frame.data.code, message: frame.data.message });
          }
        },
        onUnauthorized: () => void logout(),
        onFatalClose: (code, reason) => {
          setLastError({ code: String(code), message: reason });
          xtermRef.current?.write(`\x1b[31m[disconnected ${code}] ${reason}\x1b[0m\r\n`);
        },
      },
    });

    socketRef.current = sock;
    sock.connect();

    return () => {
      sock.close();
      socketRef.current = null;
      removeSocketState(socketKey);
    };
  }, [sessionId, logout, setSocketState, removeSocketState]);

  const clearScreen = () => {
    xtermRef.current?.clear();
    setRecentOutput([]);
    setLastError(null);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const sock = socketRef.current;
    if (!sock) return;

    if (runningCmd) {
      sock.sendInput(`${commandInput}\n`);
      xtermRef.current?.write(`${commandInput}\r\n`);
      setCommandInput('');
      return;
    }

    const cmd = commandInput.trim();
    if (!cmd) return;
    // Not programs on the server: clearing is a screen action, so do it here.
    if (/^(clear|cls)$/i.test(cmd)) {
      clearScreen();
      setCommandInput('');
      return;
    }
    setLastError(null);
    setHistory((prev) => [cmd, ...prev.filter((c) => c !== cmd)].slice(0, 100));
    setHistoryIdx(-1);
    sock.exec(cmd, 120);
    setCommandInput('');
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.ctrlKey && e.key.toLowerCase() === 'd' && runningCmd) {
      e.preventDefault();
      socketRef.current?.sendEof();
      xtermRef.current?.write('\x1b[90m^D (EOF)\x1b[0m\r\n');
      return;
    }
    if (runningCmd) return;
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (history.length === 0) return;
      const nextIdx = Math.min(history.length - 1, historyIdx + 1);
      setHistoryIdx(nextIdx);
      setCommandInput(history[nextIdx] ?? '');
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (historyIdx <= 0) {
        setHistoryIdx(-1);
        setCommandInput('');
      } else {
        const nextIdx = historyIdx - 1;
        setHistoryIdx(nextIdx);
        setCommandInput(history[nextIdx] ?? '');
      }
    }
  };

  if (!sessionId) {
    return (
      <div className="flex h-full items-center justify-center gap-3 p-4 text-xs text-muted-foreground">
        <TerminalIcon className="h-4 w-4" />
        <span>Select or create a coding session to attach the project terminal.</span>
        {onCreateSession && (
          <Button size="xs" variant="outline" onClick={onCreateSession}>
            Create session
          </Button>
        )}
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-[#0b0c10] text-slate-100">
      {/* Header / hints */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/90 px-3 py-1.5 text-[11px]">
        <div className="flex min-w-0 items-center gap-2">
          <TerminalIcon className="h-3.5 w-3.5 text-sky-400" />
          <span className="font-semibold">Command Runner</span>
          {cwd && <span className="font-mono text-slate-400">{cwd}</span>}
          <Badge variant={connected ? 'success' : 'warning'} className="text-[10px]">
            {connected ? 'connected' : 'connecting'}
          </Badge>
          {runningCmd && (
            <Badge variant="info" className="max-w-[200px] truncate font-mono text-[10px]">
              running: {runningCmd}
            </Badge>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {runningCmd && (
            <>
              <Button
                size="xs"
                variant="outline"
                className="h-6 border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700"
                onClick={() => socketRef.current?.sendEof()}
                title="Send EOF (Ctrl+D)"
              >
                Ctrl+D
              </Button>
              <Button
                size="xs"
                variant="destructive"
                className="h-6"
                onClick={() => socketRef.current?.kill()}
              >
                <Square className="h-3 w-3" />
                Kill
              </Button>
            </>
          )}
          <Button
            size="xs"
            variant="ghost"
            className="h-6 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
            onClick={clearScreen}
            aria-label="Clear terminal"
          >
            <Trash2 className="h-3 w-3" />
          </Button>
        </div>
      </div>

      {/* Allowed programs hint */}
      <div className="flex shrink-0 items-center gap-1.5 border-b border-slate-800/80 bg-slate-950/60 px-3 py-1 text-[11px] text-slate-400">
        <Info className="h-3 w-3 shrink-0 text-sky-400" />
        <span className="truncate">
          Runs one command at a time (no pipes, <code className="font-mono">&amp;&amp;</code>, or
          redirection).
          {allowedPrograms.length > 0 && (
            <>
              {' '}
              Allowed: <code className="font-mono text-slate-300">{allowedPrograms.join(', ')}</code>
            </>
          )}
        </span>
      </div>

      {/* Error banner (accessible + visible) */}
      {lastError && (
        <div
          role="alert"
          className="shrink-0 border-b border-red-500/40 bg-red-950/70 px-3 py-1 text-xs text-red-300"
        >
          <span className="font-mono font-semibold">{lastError.code}:</span> {lastError.message}
        </div>
      )}

      {/* xterm canvas */}
      <div ref={containerRef} className="min-h-0 flex-1 overflow-hidden px-2 py-1" />

      {/* Screen-reader / DOM log mirror for accessibility & testability */}
      <div className="sr-only" aria-live="polite" data-testid="terminal-output-log">
        {recentOutput.join('\n')}
      </div>

      {/* Command / stdin input bar */}
      <form
        onSubmit={handleSubmit}
        className="flex shrink-0 items-center gap-2 border-t border-slate-800 bg-slate-900 px-3 py-1.5"
      >
        <span className="font-mono text-xs text-emerald-400 select-none">
          {runningCmd ? 'stdin>' : '$'}
        </span>
        <Input
          aria-label={runningCmd ? 'Send stdin line' : 'Terminal command'}
          value={commandInput}
          onChange={(e) => setCommandInput(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={
            runningCmd
              ? 'Type line for running command stdin (Ctrl+D for EOF)…'
              : 'Enter command (e.g. python --version) — Up/Down for history'
          }
          className="h-7 flex-1 border-slate-700 bg-slate-950 font-mono text-xs text-slate-100 placeholder:text-slate-500"
        />
        <Button type="submit" size="xs" disabled={!connected}>
          {runningCmd ? (
            <>
              <CornerDownLeft className="h-3 w-3" />
              Send
            </>
          ) : (
            <>
              <Play className="h-3 w-3" />
              Run
            </>
          )}
        </Button>
      </form>
    </div>
  );
}
