import {
  FileCode,
  FileDiff,
  Folder,
  Globe,
  Image as ImageIcon,
  Maximize2,
  Minimize2,
  PanelRightClose,
  Plus,
  Terminal as TerminalIcon,
  X,
} from 'lucide-react';
import type { ComponentType, SVGProps } from 'react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import type { EditorTab } from '@/features/editor/EditorTabsPane';
import { cn } from '@/lib/utils';
import { type ToolId, TOOL_IDS, TOOL_KEYS } from './tools';

/** A plus and minus in a box, drawn in the same style as the lucide icons beside it. */
function ChangesIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <path d="M12 7v6M9 10h6M9 17h6" />
    </svg>
  );
}

const TOOLS: Record<ToolId, { label: string; icon: ComponentType<SVGProps<SVGSVGElement>> }> = {
  changes: { label: 'Changes', icon: ChangesIcon },
  preview: { label: 'Browser', icon: Globe },
  files: { label: 'Files', icon: Folder },
  terminal: { label: 'Terminal', icon: TerminalIcon },
};

const EDITOR_ICONS = { file: FileCode, diff: FileDiff, image: ImageIcon };

interface DockTabStripProps {
  tools: ToolId[];
  editorTabs: EditorTab[];
  activeId: string | null;
  maximized: boolean;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  onAddTool: (tool: ToolId) => void;
  onToggleMaximized: () => void;
  onHide: () => void;
  /** Panels offered by the + menu; all of them unless the page has fewer. */
  availableTools?: readonly ToolId[];
  /** Lines added and removed, shown beside Changes. */
  changes?: { additions?: number; deletions?: number } | null;
  /** The + menu is opening: a good time to count the changes again. */
  onOpenMenu?: () => void;
}

const ICON_BUTTON =
  'shrink-0 rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer';

/** Keeps the selected tab visible when the strip overflows. */
function scrollIntoStrip(el: HTMLElement | null) {
  el?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
}

export function DockTabStrip({
  tools,
  editorTabs,
  activeId,
  maximized,
  onSelect,
  onClose,
  onAddTool,
  onToggleMaximized,
  onHide,
  availableTools = TOOL_IDS,
  changes,
  onOpenMenu,
}: DockTabStripProps) {
  const items = [
    ...tools.map((id) => ({
      id: id as string,
      title: TOOLS[id].label,
      tooltip: TOOLS[id].label,
      icon: TOOLS[id].icon,
      dirty: false,
    })),
    ...editorTabs.map((t) => ({
      id: t.id,
      title: t.title,
      tooltip: t.path,
      icon: EDITOR_ICONS[t.kind],
      dirty: t.dirty,
    })),
  ];

  return (
    <div className="flex h-12 shrink-0 items-center gap-1 border-b border-border px-2">
      <div
        role="tablist"
        aria-label="Open panels"
        className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none]"
      >
        {items.map((item) => {
          const active = item.id === activeId;
          const Icon = item.icon;
          return (
            <div
              key={item.id}
              ref={active ? scrollIntoStrip : undefined}
              role="tab"
              aria-selected={active}
              tabIndex={active ? 0 : -1}
              title={item.tooltip}
              onClick={() => onSelect(item.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelect(item.id);
                }
              }}
              className={cn(
                'group flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg pl-2.5 pr-1.5 text-xs transition-colors',
                active
                  ? 'bg-accent font-medium text-foreground'
                  : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
              )}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="max-w-[160px] truncate">{item.title}</span>
              {item.dirty && (
                <span
                  aria-label="Unsaved changes"
                  title="Unsaved changes"
                  className="h-2 w-2 rounded-full bg-amber-500"
                />
              )}
              <button
                type="button"
                aria-label={`Close ${item.title}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onClose(item.id);
                }}
                className="rounded p-0.5 opacity-0 hover:bg-background focus-visible:opacity-100 group-hover:opacity-100 cursor-pointer"
              >
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            </div>
          );
        })}
      </div>

      <DropdownMenu onOpenChange={(open) => open && onOpenMenu?.()}>
        <DropdownMenuTrigger aria-label="Open a panel" className={ICON_BUTTON}>
          <Plus className="h-4 w-4" aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-72 p-1.5">
          {availableTools.map((id) => {
            const Icon = TOOLS[id].icon;
            return (
              <DropdownMenuItem key={id} onSelect={() => onAddTool(id)} className="gap-2.5">
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                {TOOLS[id].label}
                {id === 'changes' && Boolean(changes?.additions || changes?.deletions) && (
                  <span className="flex gap-1 text-xs tabular-nums">
                    <span className="text-emerald-600 dark:text-emerald-400">
                      +{(changes?.additions ?? 0).toLocaleString('en-US')}
                    </span>
                    <span className="text-red-600 dark:text-red-400">
                      −{(changes?.deletions ?? 0).toLocaleString('en-US')}
                    </span>
                  </span>
                )}
                {TOOL_KEYS[id] && (
                  <span className="ml-auto pl-3 text-xs text-muted-foreground">{TOOL_KEYS[id]}</span>
                )}
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuContent>
      </DropdownMenu>
      <button
        type="button"
        onClick={onToggleMaximized}
        aria-label={maximized ? 'Restore panel size' : 'Maximize panel'}
        className={cn(ICON_BUTTON, 'max-lg:hidden')}
      >
        {maximized ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
      </button>
      <button type="button" onClick={onHide} aria-label="Hide panel" className={ICON_BUTTON}>
        <PanelRightClose className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}
