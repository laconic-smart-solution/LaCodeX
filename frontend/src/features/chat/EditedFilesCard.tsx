import { FileText } from 'lucide-react';
import { useState } from 'react';
import { cn } from '@/lib/utils';
import type { MergedToolItem } from '@/stores/sessionEvents';
import { formatEditCount, summarizeEdits, toolEditStats } from './editSummary';

const PREVIEW_COUNT = 3;

export function EditedFilesCard({
  tools,
  onOpenFile,
}: {
  tools: MergedToolItem[];
  onOpenFile?: (path: string) => void;
}) {
  const summary = summarizeEdits(tools);
  const [showAll, setShowAll] = useState(false);
  const [showChanges, setShowChanges] = useState(false);
  const visible = showAll ? summary.files : summary.files.slice(0, PREVIEW_COUNT);
  const hidden = Math.max(0, summary.files.length - PREVIEW_COUNT);
  const fileWord = summary.files.length === 1 ? 'file' : 'files';

  return (
    <div className="rounded-xl border border-border/80 bg-card/40 px-3 py-2 text-sm">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-[13px]">
          <span className="font-medium text-foreground">
            {summary.running ? 'Editing' : 'Edited'} {summary.files.length} {fileWord}
          </span>
          <span className="font-mono text-xs text-emerald-500">+{formatEditCount(summary.added)}</span>
          <span className="font-mono text-xs text-red-400">-{formatEditCount(summary.removed)}</span>
        </div>
        <button
          type="button"
          className="shrink-0 text-xs text-muted-foreground hover:text-foreground"
          onClick={() => setShowChanges((open) => !open)}
        >
          {showChanges ? 'Hide changes' : 'View changes'}
        </button>
      </div>

      <ul className="mt-2 space-y-1">
        {visible.map((file) => (
          <li key={file.path}>
            <button
              type="button"
              className="flex w-full items-center gap-2 rounded-md px-1 py-0.5 text-left hover:bg-accent/60"
              onClick={() => onOpenFile?.(file.path)}
            >
              <FileText className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate text-[13px] text-foreground">
                {file.path.split(/[\\/]/).pop() || file.path}
              </span>
              <span className="font-mono text-[11px] text-emerald-500">+{formatEditCount(file.added)}</span>
              <span className="font-mono text-[11px] text-red-400">-{formatEditCount(file.removed)}</span>
            </button>
          </li>
        ))}
      </ul>

      {hidden > 0 && !showAll && (
        <button
          type="button"
          className="mt-1 px-1 text-xs text-muted-foreground hover:text-foreground"
          onClick={() => setShowAll(true)}
        >
          Show {hidden} more
        </button>
      )}

      {showChanges && (
        <div className="mt-2 space-y-2 border-t border-border/70 pt-2">
          {tools.map((tool) => {
            const stats = toolEditStats(tool);
            const oldStr = typeof tool.input.old_string === 'string' ? tool.input.old_string : null;
            const newStr =
              typeof tool.input.new_string === 'string'
                ? tool.input.new_string
                : typeof tool.input.content === 'string'
                  ? tool.input.content
                  : null;
            return (
              <div key={tool.key} className="overflow-hidden rounded-md border border-border font-mono text-[11px]">
                <div className="bg-muted/50 px-2 py-1 text-muted-foreground">{stats?.path || tool.name}</div>
                {oldStr !== null && (
                  <pre className="whitespace-pre-wrap bg-red-500/10 px-2 py-1 text-red-700 dark:text-red-300">
                    {oldStr}
                  </pre>
                )}
                {newStr !== null && (
                  <pre
                    className={cn(
                      'whitespace-pre-wrap px-2 py-1',
                      oldStr !== null
                        ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                        : 'text-foreground',
                    )}
                  >
                    {newStr}
                  </pre>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
