import { useEffect, useEffectEvent } from 'react';

/** The fixed panels the right-hand side of a session can open, in the order of the + menu. */
export const TOOL_IDS = ['changes', 'preview', 'files', 'terminal'] as const;
export type ToolId = (typeof TOOL_IDS)[number];

export function isToolId(id: string): id is ToolId {
  return (TOOL_IDS as readonly string[]).includes(id);
}

const isMac = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform);
const MOD = isMac ? '⌘⇧' : 'Ctrl+Shift+';

/** Shown in the + menu; the keys themselves are handled below. */
export const TOOL_KEYS: Partial<Record<ToolId, string>> = {
  changes: `${MOD}D`,
  files: `${MOD}F`,
  terminal: isMac ? '⌃`' : 'Ctrl+`',
};

export function toolForKey(event: KeyboardEvent): ToolId | null {
  if (event.altKey) return null;
  if (event.ctrlKey && !event.shiftKey && !event.metaKey && event.code === 'Backquote') return 'terminal';
  if (!(isMac ? event.metaKey : event.ctrlKey) || !event.shiftKey) return null;
  const key = event.key.toLowerCase();
  return key === 'd' ? 'changes' : key === 'f' ? 'files' : null;
}

/** Opens a panel from the keyboard, also while typing in the message box or the terminal. */
export function useToolKeys(open: (tool: ToolId) => void, available: readonly ToolId[] = TOOL_IDS) {
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    const tool = toolForKey(event);
    if (!tool || !available.includes(tool)) return;
    event.preventDefault();
    event.stopPropagation();
    open(tool);
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKey(event);
    window.addEventListener('keydown', listener, true);
    return () => window.removeEventListener('keydown', listener, true);
  }, []);
}
