import {
  FileCode,
  FileDiff,
  FolderTree,
  GitBranch,
  Image as ImageIcon,
  type LucideIcon,
  Maximize2,
  Minimize2,
  PanelRightClose,
  Plus,
  Search,
  SquareArrowOutUpRight,
  Terminal as TerminalIcon,
  X,
} from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import type { EditorTab } from '@/features/editor/EditorTabsPane';
import { cn } from '@/lib/utils';
import { type ToolId, TOOL_IDS } from './tools';

const TOOLS: Record<ToolId, { label: string; icon: LucideIcon }> = {
  files: { label: 'Files', icon: FolderTree },
  search: { label: 'Search', icon: Search },
  changes: { label: 'Changes', icon: GitBranch },
  terminal: { label: 'Terminal', icon: TerminalIcon },
  preview: { label: 'Preview', icon: SquareArrowOutUpRight },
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
        className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto"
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

      <DropdownMenu>
        <DropdownMenuTrigger aria-label="Open a panel" className={ICON_BUTTON}>
          <Plus className="h-4 w-4" aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44">
          {availableTools.map((id) => {
            const Icon = TOOLS[id].icon;
            return (
              <DropdownMenuItem key={id} onSelect={() => onAddTool(id)}>
                <Icon className="h-4 w-4" />
                {TOOLS[id].label}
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
