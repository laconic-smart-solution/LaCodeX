import {
  AlertTriangle,
  Download,
  Eye,
  FileDiff,
  Pencil,
  RefreshCw,
  Save,
} from 'lucide-react';
import { lazy, Suspense, useEffect, useState } from 'react';
import { filesApi } from '@/api/endpoints';
import { LoadingState } from '@/components/shared/LoadingState';
import { Button } from '@/components/ui/button';
import { ImagePreview } from './ImagePreview';

const MonacoCodeEditor = lazy(() =>
  import('./MonacoPane').then((m) => ({ default: m.MonacoCodeEditor })),
);
const MonacoDiffView = lazy(() =>
  import('./MonacoPane').then((m) => ({ default: m.MonacoDiffView })),
);

export interface EditorTab {
  id: string;
  kind: 'file' | 'diff' | 'image';
  path: string;
  title: string;
  content: string;
  savedContent: string;
  etag: string | null;
  dirty: boolean;
  loading?: boolean;
  binary?: boolean;
  tooLarge?: boolean;
  error?: string | null;
  targetLine?: number | null;
  changedByAgent?: boolean;
  // Diff tab fields
  diffOriginal?: string;
  diffModified?: string;
  diffSubtitle?: string;
}

export interface EditorTabsPaneProps {
  projectId: string;
  tabs: EditorTab[];
  activeTabId: string | null;
  savingTabId: string | null;
  onChangeContent: (id: string, content: string) => void;
  onSaveTab: (id: string) => void;
  onReloadFromServer: (id: string) => void;
  onCompareWithServer: (id: string) => void;
}

export function EditorTabsPane({
  projectId,
  tabs,
  activeTabId,
  savingTabId,
  onChangeContent,
  onSaveTab,
  onReloadFromServer,
  onCompareWithServer,
}: EditorTabsPaneProps) {
  const activeTab = tabs.find((t) => t.id === activeTabId) ?? null;
  const [previewing, setPreviewing] = useState<Record<string, boolean>>({});
  const canPreview = activeTab?.kind === 'file' && /\.(html?|svg)$/i.test(activeTab.path);
  const showPreview = Boolean(activeTab && canPreview && previewing[activeTab.id]);

  // Global Ctrl+S fallback when focus isn't inside Monaco
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        if (activeTab && activeTab.kind === 'file' && !activeTab.binary && !activeTab.tooLarge) {
          e.preventDefault();
          onSaveTab(activeTab.id);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTab, onSaveTab]);

  if (!activeTab) return null;

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Active tab toolbar */}
      {activeTab && (
        <div className="flex h-8 shrink-0 items-center justify-between gap-2 border-b border-border bg-card px-3 text-xs">
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate font-mono text-muted-foreground">{activeTab.path}</span>
            {activeTab.diffSubtitle && (
              <span className="text-[11px] text-primary">{activeTab.diffSubtitle}</span>
            )}
          </div>
          {activeTab.kind === 'file' && !activeTab.binary && !activeTab.tooLarge && (
            <div className="flex items-center gap-1.5">
              {canPreview && (
                <Button
                  size="xs"
                  variant="ghost"
                  aria-pressed={showPreview}
                  onClick={() =>
                    setPreviewing((prev) => ({ ...prev, [activeTab.id]: !prev[activeTab.id] }))
                  }
                >
                  {showPreview ? <Pencil className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                  {showPreview ? 'Code' : 'Preview'}
                </Button>
              )}
              <Button
                size="xs"
                variant="ghost"
                onClick={() => onReloadFromServer(activeTab.id)}
                title="Reload from disk"
              >
                <RefreshCw className="h-3 w-3" />
              </Button>
              <Button
                size="xs"
                variant={activeTab.dirty ? 'default' : 'outline'}
                disabled={savingTabId === activeTab.id || activeTab.loading}
                onClick={() => onSaveTab(activeTab.id)}
              >
                <Save className="h-3 w-3" />
                {savingTabId === activeTab.id ? 'Saving…' : 'Save'}
              </Button>
            </div>
          )}
        </div>
      )}

      {/* Agent changed dirty file banner */}
      {activeTab?.changedByAgent && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 border-b border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-xs text-amber-900 dark:text-amber-200"
        >
          <span className="flex items-center gap-1.5">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            This file was changed by the coding agent while you have unsaved edits.
          </span>
          <div className="flex items-center gap-1.5">
            <Button size="xs" variant="outline" onClick={() => onCompareWithServer(activeTab.id)}>
              <FileDiff className="h-3 w-3" />
              Diff
            </Button>
            <Button size="xs" variant="outline" onClick={() => onReloadFromServer(activeTab.id)}>
              <RefreshCw className="h-3 w-3" />
              Reload
            </Button>
          </div>
        </div>
      )}

      {/* Editor surface */}
      <div className="min-h-0 flex-1 overflow-hidden">
        {!activeTab ? null : activeTab.loading ? (
          <LoadingState label={`Opening ${activeTab.path}…`} />
        ) : activeTab.binary || activeTab.tooLarge ? (
          <div className="flex h-full flex-col items-center justify-center p-6 text-center">
            <AlertTriangle className="mb-2 h-7 w-7 text-amber-500" />
            <p className="text-sm font-medium">
              {activeTab.binary
                ? 'Binary file cannot be edited in text editor'
                : 'File is too large to open in the editor'}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">{activeTab.path}</p>
            <Button
              size="sm"
              variant="outline"
              className="mt-4"
              onClick={() => void filesApi.download(projectId, activeTab.path)}
            >
              <Download className="h-3.5 w-3.5" />
              Download file
            </Button>
          </div>
        ) : activeTab.error ? (
          <div className="flex h-full flex-col items-center justify-center p-6 text-center text-destructive">
            <p className="text-sm font-medium">{activeTab.error}</p>
            <Button
              size="sm"
              variant="outline"
              className="mt-3"
              onClick={() => onReloadFromServer(activeTab.id)}
            >
              Retry
            </Button>
          </div>
        ) : activeTab.kind === 'image' ? (
          <ImagePreview projectId={projectId} path={activeTab.path} />
        ) : showPreview ? (
          // sandbox="" = no scripts, no same-origin access: project HTML is untrusted.
          <iframe
            title={`Preview of ${activeTab.title}`}
            sandbox=""
            srcDoc={activeTab.content}
            className="h-full w-full border-0 bg-white"
          />
        ) : activeTab.kind === 'diff' ? (
          <Suspense fallback={<LoadingState label="Loading diff editor…" />}>
            <MonacoDiffView
              path={activeTab.path}
              original={activeTab.diffOriginal ?? ''}
              modified={activeTab.diffModified ?? ''}
            />
          </Suspense>
        ) : (
          <Suspense fallback={<LoadingState label="Loading editor…" />}>
            <MonacoCodeEditor
              path={activeTab.path}
              value={activeTab.content}
              line={activeTab.targetLine}
              onChange={(val) => onChangeContent(activeTab.id, val)}
              onSave={() => onSaveTab(activeTab.id)}
            />
          </Suspense>
        )}
      </div>
    </div>
  );
}
