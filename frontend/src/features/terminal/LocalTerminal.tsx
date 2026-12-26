import { FitAddon } from '@xterm/addon-fit';
import { type ITheme, Terminal } from '@xterm/xterm';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { type DesktopBridge } from '@/platform/desktop';

/** The terminal wears the app's own colours, in light and dark. */
function appTheme(): ITheme {
  const css = getComputedStyle(document.documentElement);
  const color = (name: string) => css.getPropertyValue(name).trim();
  const dark = document.documentElement.classList.contains('dark');
  return {
    background: color('--background'),
    foreground: color('--foreground'),
    cursor: color('--foreground'),
    cursorAccent: color('--background'),
    selectionBackground: dark ? '#ffffff33' : '#00000026',
    ...(dark
      ? {}
      : {
          // The usual bright colours are too pale on a light background.
          green: '#2f7d32',
          yellow: '#8a6100',
          cyan: '#0b7285',
          white: '#5c5c5c',
          brightBlack: '#767676',
          brightGreen: '#2f7d32',
          brightYellow: '#8a6100',
          brightCyan: '#0b7285',
          brightWhite: '#3d3d3d',
        }),
  };
}

/** A real shell on this computer, in the chat's folder. It keeps running while the panel is hidden. */
export function LocalTerminal({
  terminal,
  sessionId,
  folder,
  active,
}: {
  terminal: NonNullable<DesktopBridge['terminal']>;
  sessionId: string;
  folder: string;
  active: boolean;
}) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const [ended, setEnded] = useState<string | null>(null);
  const [run, setRun] = useState(0);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const term = new Terminal({
      cursorBlink: true,
      fontSize: 12,
      fontFamily: '"JetBrains Mono Variable", "Cascadia Code", ui-monospace, Consolas, monospace',
      theme: appTheme(),
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host);
    fit.fit();
    termRef.current = term;

    // Copy a selection with Ctrl+C and paste with Ctrl+V; without a selection Ctrl+C stops the command.
    term.attachCustomKeyEventHandler((event) => {
      if (event.type !== 'keydown' || !event.ctrlKey || event.altKey || event.shiftKey) return true;
      const key = event.key.toLowerCase();
      return !(key === 'v' || (key === 'c' && term.hasSelection()));
    });

    let gone = false;
    let seen: number | null = null;
    // Old output can hold questions to the terminal; answering them again would type into the shell.
    let replaying = true;
    const waiting: { data: string; from: number }[] = [];
    const show = (chunk: { data: string; from: number }) => {
      if (seen === null) waiting.push(chunk);
      else if (chunk.from >= seen) term.write(chunk.data);
    };
    const offData = terminal.onData((chunk) => {
      if (chunk.sessionId === sessionId) show(chunk);
    });
    const offExit = terminal.onExit((end) => {
      if (end.sessionId === sessionId) setEnded('The terminal has closed.');
    });
    term.onData((data) => {
      if (!replaying) terminal.input(sessionId, data);
    });
    term.onResize(({ cols, rows }) => terminal.resize(sessionId, cols, rows));
    terminal
      .open(sessionId, folder, term.cols, term.rows)
      .then((result) => {
        if (gone) return;
        if (!result.ok) {
          setEnded(result.error);
          return;
        }
        term.write(result.replay, () => {
          replaying = false;
        });
        seen = result.total;
        waiting.splice(0).forEach(show);
      })
      .catch(() => {
        if (!gone) setEnded('The terminal could not start.');
      });

    const resize = new ResizeObserver(() => {
      // Hidden panels have no size; fitting to that would squash the output.
      if (host.clientWidth > 0 && host.clientHeight > 0) fit.fit();
    });
    resize.observe(host);
    const theme = new MutationObserver(() => {
      term.options.theme = appTheme();
    });
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });

    return () => {
      gone = true;
      offData();
      offExit();
      resize.disconnect();
      theme.disconnect();
      term.dispose();
      termRef.current = null;
    };
  }, [terminal, sessionId, folder, run]);

  useEffect(() => {
    if (active) termRef.current?.focus();
  }, [active, run]);

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <div ref={hostRef} role="group" aria-label="Terminal" className="min-h-0 flex-1 overflow-hidden px-3 py-2" />
      {ended && (
        <div role="status" className="flex shrink-0 items-center justify-between gap-2 border-t border-border px-3 py-2 text-xs text-muted-foreground">
          <span>{ended}</span>
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() => {
              setEnded(null);
              setRun((n) => n + 1);
            }}
          >
            Open again
          </Button>
        </div>
      )}
    </div>
  );
}
