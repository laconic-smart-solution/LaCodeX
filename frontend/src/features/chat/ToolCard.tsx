import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FileEdit,
  FileSearch,
  Layers,
  Loader2,
  Terminal,
  Wrench,
  XCircle,
} from 'lucide-react';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { MergedToolItem, TimelineItem } from '@/stores/sessionEvents';

const COMPACT_TOOLS = new Set(['Read', 'Grep', 'Glob', 'LS', 'TodoWrite', 'WebSearch', 'WebFetch']);
const SHELL_TOOLS = new Set(['Bash', 'PowerShell']);
const EDIT_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);

function extractFilePath(input: Record<string, unknown>): string | null {
  const candidate = input.file_path ?? input.path ?? input.notebook_path;
  return typeof candidate === 'string' && candidate.trim() ? candidate : null;
}

export interface ToolCardProps {
  tool: MergedToolItem;
  onOpenFile?: (path: string) => void;
  renderChildItem?: (item: TimelineItem) => React.ReactNode;
}

export function ToolCard({ tool, onOpenFile, renderChildItem }: ToolCardProps) {
  const isCompact = COMPACT_TOOLS.has(tool.name);
  const isShell = SHELL_TOOLS.has(tool.name);
  const isEdit = EDIT_TOOLS.has(tool.name);
  const isTask = tool.name === 'Task';
  const failed = tool.status === 'failed' || Boolean(tool.isError);

  // Completed and running tools stay one line, including after the chat is reopened.
  const [userExpanded, setUserExpanded] = useState<boolean | null>(null);
  const expanded = userExpanded ?? failed;

  const filePath = extractFilePath(tool.input);
  const command = typeof tool.input.command === 'string' ? tool.input.command : null;
  const oldStr = typeof tool.input.old_string === 'string' ? tool.input.old_string : null;
  const newStr = typeof tool.input.new_string === 'string' ? tool.input.new_string : null;

  const statusIcon =
    tool.status === 'running' ? (
      <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-500" aria-label="Running" />
    ) : tool.status === 'failed' || tool.isError ? (
      <XCircle className="h-3.5 w-3.5 text-destructive" aria-label="Failed" />
    ) : (
      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" aria-label="Completed" />
    );

  const toolIcon = isShell ? (
    <Terminal className="h-3.5 w-3.5 text-amber-500" />
  ) : isEdit ? (
    <FileEdit className="h-3.5 w-3.5 text-sky-500" />
  ) : isCompact ? (
    <FileSearch className="h-3.5 w-3.5 text-muted-foreground" />
  ) : isTask ? (
    <Layers className="h-3.5 w-3.5 text-purple-500" />
  ) : (
    <Wrench className="h-3.5 w-3.5 text-muted-foreground" />
  );

  const summary = command
    ? command
    : filePath
      ? filePath
      : typeof tool.input.pattern === 'string'
        ? `${tool.input.pattern}${tool.input.path ? ` in ${String(tool.input.path)}` : ''}`
        : typeof tool.input.description === 'string'
          ? tool.input.description
          : '';

  return (
    <div
      className={cn(
        'rounded-lg text-xs',
        tool.isError || tool.status === 'failed'
          ? 'bg-destructive/5'
          : 'bg-transparent',
      )}
    >
      <div className="flex items-center justify-between gap-2 px-2.5 py-1.5">
        <button
          type="button"
          onClick={() => setUserExpanded((open) => !(open ?? failed))}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring cursor-pointer"
        >
          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          )}
          {toolIcon}
          <span className="font-semibold text-foreground">{tool.name}</span>
          {summary && (
            <span className="truncate font-mono text-[11px] text-muted-foreground">{summary}</span>
          )}
        </button>

        <div className="flex shrink-0 items-center gap-1.5">
          {isEdit && filePath && onOpenFile && (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              className="h-6 px-1.5 text-[11px]"
              onClick={() => onOpenFile(filePath)}
            >
              <ExternalLink className="h-3 w-3" />
              Open
            </Button>
          )}
          {isTask && tool.children.length > 0 && (
            <Badge variant="secondary" className="text-[10px]">
              {tool.children.length} steps
            </Badge>
          )}
          {statusIcon}
        </div>
      </div>

      {expanded && (
        <div className="space-y-2 border-t border-border/70 px-2.5 py-2">
          {/* Shell command */}
          {isShell && command && (
            <div className="rounded bg-[#0d1117] px-2.5 py-1.5 font-mono text-[11px] text-slate-100">
              <span className="select-none text-emerald-400">$ </span>
              <span className="break-all">{command}</span>
            </div>
          )}

          {/* Edit old_string / new_string diff */}
          {isEdit && (oldStr !== null || newStr !== null) && (
            <div className="overflow-x-auto rounded border border-border font-mono text-[11px]">
              {oldStr !== null && (
                <div className="bg-red-500/10 px-2 py-1 text-red-700 dark:text-red-300">
                  {oldStr.split('\n').map((line, i) => (
                    <div key={`o-${i}`} className="whitespace-pre-wrap">
                      - {line}
                    </div>
                  ))}
                </div>
              )}
              {newStr !== null && (
                <div className="bg-emerald-500/10 px-2 py-1 text-emerald-700 dark:text-emerald-300">
                  {newStr.split('\n').map((line, i) => (
                    <div key={`n-${i}`} className="whitespace-pre-wrap">
                      + {line}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Unknown / generic tool input JSON */}
          {!isShell && !isEdit && !isTask && Object.keys(tool.input).length > 0 && (
            <pre className="max-h-40 overflow-auto rounded bg-muted/60 p-2 font-mono text-[11px] text-muted-foreground">
              {JSON.stringify(tool.input, null, 2)}
            </pre>
          )}

          {/* Nested sub-agent children under Task */}
          {isTask && tool.children.length > 0 && renderChildItem && (
            <div className="space-y-2 border-l-2 border-purple-500/40 pl-3">
              {tool.children.map((child) => (
                <div key={child.key}>{renderChildItem(child)}</div>
              ))}
            </div>
          )}

          {/* Tool output */}
          {tool.result !== undefined && (
            <pre
              className={cn(
                'max-h-56 overflow-auto whitespace-pre-wrap break-words rounded p-2 font-mono text-[11px]',
                tool.isError
                  ? 'bg-destructive/10 text-destructive'
                  : 'bg-muted/60 text-foreground',
              )}
            >
              {tool.result || '(empty output)'}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}
