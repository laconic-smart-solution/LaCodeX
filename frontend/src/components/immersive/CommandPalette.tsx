import * as DialogPrimitive from '@radix-ui/react-dialog';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight,
  CornerDownLeft,
  FolderGit2,
  LogOut,
  Moon,
  PanelLeft,
  Search,
  Sparkles,
  Sun,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { projectsApi } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/utils';
import { getDesktop } from '@/platform/desktop';

export interface PaletteCommand {
  id: string;
  label: string;
  hint?: string;
  group: string;
  icon: LucideIcon;
  keywords?: string;
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  navItems: { to: string; label: string; icon: LucideIcon; group: string }[];
  theme: 'light' | 'dark' | 'system';
  onToggleTheme: () => void;
  onToggleSidebar: () => void;
  onSignOut?: () => void;
  canCode: boolean;
  onPluginsBlocked?: () => void;
}

/** Scores a fuzzy, in-order character match; higher is better, -1 means no match. */
function fuzzyScore(text: string, query: string): number {
  if (!query) return 0;
  const t = text.toLowerCase();
  const q = query.toLowerCase();
  const direct = t.indexOf(q);
  if (direct >= 0) return 1000 - direct;
  let ti = 0;
  let score = 0;
  for (const ch of q) {
    const found = t.indexOf(ch, ti);
    if (found < 0) return -1;
    score += found === ti ? 6 : 1;
    ti = found + 1;
  }
  return score;
}

export function CommandPalette({
  open,
  onOpenChange,
  navItems,
  theme,
  onToggleTheme,
  onToggleSidebar,
  onSignOut,
  canCode,
  onPluginsBlocked,
}: CommandPaletteProps) {
  const { t } = useI18n();
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/50 animate-fade-in" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            inputRef.current?.focus();
          }}
          className="fixed left-1/2 top-[14vh] z-50 w-[min(640px,calc(100vw-2rem))] -translate-x-1/2 overflow-hidden rounded-2xl border border-border bg-popover text-popover-foreground shadow-[0_32px_80px_-24px_rgb(0_0_0/0.6)] animate-scale-in focus:outline-none"
        >
          <DialogPrimitive.Title className="sr-only">{t('palette.title')}</DialogPrimitive.Title>
          <PaletteBody
            inputRef={inputRef}
            close={() => onOpenChange(false)}
            navItems={navItems}
            theme={theme}
            onToggleTheme={onToggleTheme}
            onToggleSidebar={onToggleSidebar}
            onSignOut={onSignOut}
            canCode={canCode}
            onPluginsBlocked={onPluginsBlocked}
          />
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

type PaletteBodyProps = Omit<CommandPaletteProps, 'open' | 'onOpenChange'> & {
  inputRef: React.RefObject<HTMLInputElement | null>;
  close: () => void;
};

/** Mounted only while the palette is open, so its query and selection start fresh every time. */
function PaletteBody({
  inputRef,
  close,
  navItems,
  theme,
  onToggleTheme,
  onToggleSidebar,
  onSignOut,
  canCode,
  onPluginsBlocked,
}: PaletteBodyProps) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  const projectsQuery = useQuery({
    queryKey: queryKeys.projects({ limit: 50, offset: 0 }),
    queryFn: () => projectsApi.list({ limit: 50, offset: 0 }),
    enabled: canCode,
    staleTime: 30_000,
  });

  const commands = useMemo<PaletteCommand[]>(() => {
    const go = (to: string) => () => {
      if (to === '/plugins' && !getDesktop()) {
        onPluginsBlocked?.();
        return;
      }
      navigate(to);
    };
    const list: PaletteCommand[] = navItems.map((n) => ({
      id: `nav:${n.to}`,
      label: n.label,
      group: n.group,
      icon: n.icon,
      hint: n.to,
      run: go(n.to),
    }));
    for (const p of projectsQuery.data?.items ?? []) {
      list.push({
        id: `project:${p.id}`,
        label: p.name,
        hint: p.slug,
        group: t('palette.projects'),
        icon: FolderGit2,
        keywords: p.description ?? '',
        run: go(`/projects/${p.id}`),
      });
    }
    list.push(
      {
        id: 'action:theme',
        label: theme === 'dark' ? t('nav.lightTheme') : t('nav.darkTheme'),
        group: t('palette.actions'),
        icon: theme === 'dark' ? Sun : Moon,
        keywords: 'appearance mode',
        run: onToggleTheme,
      },
      {
        id: 'action:sidebar',
        label: t('palette.toggleSidebar'),
        group: t('palette.actions'),
        icon: PanelLeft,
        keywords: 'collapse expand navigation',
        run: onToggleSidebar,
      },
    );
    if (onSignOut) {
      list.push({ id: 'action:signout', label: t('nav.signOut'), group: t('palette.actions'), icon: LogOut, run: onSignOut });
    }
    return list;
  }, [navItems, projectsQuery.data, theme, onToggleTheme, onToggleSidebar, onSignOut, onPluginsBlocked, navigate, t]);

  const results = useMemo(() => {
    const q = query.trim();
    if (!q) return commands;
    return commands
      .map((c) => ({ c, s: Math.max(fuzzyScore(c.label, q), fuzzyScore(`${c.hint ?? ''} ${c.keywords ?? ''}`, q) - 50) }))
      .filter((x) => x.s >= 0)
      .sort((a, b) => b.s - a.s)
      .map((x) => x.c);
  }, [commands, query]);

  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(`[data-index="${active}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const runAt = (i: number) => {
    const cmd = results[i];
    if (!cmd) return;
    close();
    cmd.run();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => Math.min(results.length - 1, a + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      runAt(active);
    }
  };

  return (
    <div>
      <div className="flex items-center gap-3 border-b border-border px-4">
        <Search className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
        <input
          ref={inputRef}
          value={query}
          onKeyDown={onKeyDown}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          placeholder={t('palette.placeholder')}
          aria-label={t('palette.search')}
          role="combobox"
          aria-expanded="true"
          aria-controls="command-results"
          aria-activedescendant={results[active] ? `cmd-${results[active].id}` : undefined}
          className="h-14 flex-1 bg-transparent text-[15px] text-foreground placeholder:text-muted-foreground focus:outline-none focus-visible:shadow-none focus-visible:outline-none"
        />
        <kbd className="rounded-md border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
          ESC
        </kbd>
      </div>

      <div id="command-results" ref={listRef} role="listbox" aria-label="Commands" className="max-h-[52vh] overflow-y-auto p-2">
        {results.length === 0 && (
          <div className="flex flex-col items-center gap-2 px-4 py-10 text-center text-sm text-muted-foreground">
            <Sparkles className="h-5 w-5 text-primary" aria-hidden="true" />
            Nothing matches “{query}”.
          </div>
        )}
        {results.map((cmd, i) => {
          const header = i === 0 || results[i - 1].group !== cmd.group ? cmd.group : null;
          const Icon = cmd.icon;
          const isActive = i === active;
          return (
            <div key={cmd.id}>
              {header && (
                <div className="px-3 pb-1 pt-3 text-xs font-medium text-muted-foreground">
                  {header}
                </div>
              )}
              <div
                id={`cmd-${cmd.id}`}
                role="option"
                tabIndex={-1}
                aria-selected={isActive}
                data-index={i}
                onMouseMove={() => setActive(i)}
                onClick={() => runAt(i)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    runAt(i);
                  }
                }}
                className={cn(
                  'flex h-11 cursor-pointer items-center gap-3 rounded-lg px-3 text-sm transition-colors duration-100',
                  isActive
                    ? 'bg-accent text-foreground shadow-[inset_0_0_0_1px_var(--border)]'
                    : 'text-muted-foreground',
                )}
              >
                <span
                  className={cn(
                    'flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-border bg-muted transition-colors',
                    isActive && 'border-transparent bg-primary text-primary-foreground',
                  )}
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1 truncate font-medium">{cmd.label}</span>
                {cmd.hint && <span className="truncate font-mono text-[11px] opacity-60">{cmd.hint}</span>}
                <ArrowRight
                  className={cn('h-4 w-4 shrink-0 transition-[opacity,transform] duration-150', isActive ? 'translate-x-0 opacity-100' : '-translate-x-1 opacity-0')}
                  aria-hidden="true"
                />
              </div>
            </div>
          );
        })}
      </div>

      <div className="flex items-center justify-between gap-3 border-t border-border px-4 py-2 text-[11px] text-muted-foreground">
        <span className="flex items-center gap-3">
          <span className="flex items-center gap-1">
            <kbd className="rounded border border-border bg-muted px-1 font-mono">↑</kbd>
            <kbd className="rounded border border-border bg-muted px-1 font-mono">↓</kbd>
            move
          </span>
          <span className="flex items-center gap-1">
            <CornerDownLeft className="h-3 w-3" aria-hidden="true" /> open
          </span>
        </span>
        <span>Ctrl K to close</span>
      </div>
    </div>
  );
}
