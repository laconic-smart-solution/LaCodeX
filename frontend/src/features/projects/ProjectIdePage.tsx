import { useQuery, useQueryClient } from '@tanstack/react-query';
import { GitBranch, PanelRightOpen } from 'lucide-react';
import { type PointerEvent as ReactPointerEvent, useCallback, useEffect, useState } from 'react';
import { type BlockerFunction, useBlocker, useParams, useSearchParams } from 'react-router';
import { isApiError } from '@/api/client';
import { filesApi, gitApi, projectsApi, sessionsApi } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
import { ConfirmDialog } from '@/components/shared/ConfirmDialog';
import { ErrorState } from '@/components/shared/ErrorState';
import { LoadingState } from '@/components/shared/LoadingState';
import { NotFoundPage } from '@/components/shared/NotFoundPage';
import { SocketStatusPill } from '@/components/shared/SocketStatusPill';
import { Button } from '@/components/ui/button';
import { ChatPanel } from '@/features/chat/ChatPanel';
import { type EditorTab, EditorTabsPane } from '@/features/editor/EditorTabsPane';
import { EtagConflictDialog } from '@/features/editor/EtagConflictDialog';
import { imageMimeType } from '@/features/editor/fileTypes';
import { FileTreePane } from '@/features/files/FileTreePane';
import { GitPanel } from '@/features/git/GitPanel';
import { LinkPreviewPane } from '@/features/preview/LinkPreviewPane';
import { TerminalPanel } from '@/features/terminal/TerminalPanel';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui';
import { DockTabStrip } from './DockTabStrip';
import { isToolId, type ToolId, useToolKeys } from './tools';

export function ProjectIdePage() {
  const { projectId = '' } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const addToast = useUiStore((s) => s.addToast);

  const [tabs, setTabs] = useState<EditorTab[]>([]);
  // The right panel's active tab: a tool id or an editor tab id.
  const [activeTabId, setActiveTabId] = useState<string | null>('files');
  const [tools, setTools] = useState<ToolId[]>(['files', 'changes', 'terminal']);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  // A panel loads when first shown, then stays mounted (hidden) so its folders, commit
  // text and terminal output survive tab switches.
  const [loaded, setLoaded] = useState<ToolId[]>(['files']);
  const markLoaded = useCallback((id: string) => {
    if (!isToolId(id)) return;
    setLoaded((prev) => (prev.includes(id) ? prev : [...prev, id]));
  }, []);
  const [maximized, setMaximized] = useState(false);
  const dock = useUiStore((s) => s.dock);
  const setDockOpen = useUiStore((s) => s.setDockOpen);
  const setDockWidth = useUiStore((s) => s.setDockWidth);
  const [savingTabId, setSavingTabId] = useState<string | null>(null);
  const [closingDirtyTab, setClosingDirtyTab] = useState<EditorTab | null>(null);
  const [conflictState, setConflictState] = useState<{
    tabId: string;
    path: string;
    requestId?: string | null;
  } | null>(null);
  const [conflictBusy, setConflictBusy] = useState(false);

  const selectedSessionId = searchParams.get('session');
  const handleSelectSession = useCallback(
    (sessionId: string) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set('session', sessionId);
          next.delete('new');
          return next;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const projectQuery = useQuery({
    queryKey: queryKeys.project(projectId),
    queryFn: () => projectsApi.get(projectId),
    enabled: Boolean(projectId),
    retry: false,
  });

  const hasDirtyTabs = tabs.some((t) => t.kind === 'file' && t.dirty);

  // Warn before browser refresh/close if dirty tabs exist
  useEffect(() => {
    if (!hasDirtyTabs) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [hasDirtyTabs]);

  const sessionQuery = useQuery({
    queryKey: queryKeys.session(selectedSessionId ?? ''),
    queryFn: () => sessionsApi.get(selectedSessionId!),
    enabled: Boolean(selectedSessionId) && searchParams.get('mock') !== '1',
  });

  // Warn before leaving the project with unsaved edits; switching sessions keeps them.
  const blocker = useBlocker(
    useCallback(
      ({ currentLocation, nextLocation }: Parameters<BlockerFunction>[0]) =>
        hasDirtyTabs && currentLocation.pathname !== nextLocation.pathname,
      [hasDirtyTabs],
    ),
  );

  const showTool = (tool: ToolId) => {
    setTools((prev) => (prev.includes(tool) ? prev : [...prev, tool]));
    setActiveTabId(tool);
    markLoaded(tool);
    setDockOpen(true);
  };

  useToolKeys(showTool);

  // Shares the Changes panel's data; counted again each time the + menu opens.
  const gitStatus = useQuery({
    queryKey: queryKeys.gitStatus(projectId),
    queryFn: () => gitApi.status(projectId),
    enabled: false,
    retry: false,
  });

  const openLink = (url: string) => {
    setPreviewUrl(url);
    showTool('preview');
  };

  const openFile = useCallback(
    async (path: string, line?: number | null) => {
      const tabId = `file:${path}`;
      setDockOpen(true);
      const existing = tabs.find((t) => t.id === tabId);
      if (existing) {
        setActiveTabId(tabId);
        if (line != null) {
          setTabs((prev) => prev.map((t) => (t.id === tabId ? { ...t, targetLine: line } : t)));
        }
        return;
      }

      const title = path.split('/').pop() || path;
      if (imageMimeType(path)) {
        setTabs((prev) => [
          ...prev,
          {
            id: tabId,
            kind: 'image',
            path,
            title,
            content: '',
            savedContent: '',
            etag: null,
            dirty: false,
          },
        ]);
        setActiveTabId(tabId);
        return;
      }
      setTabs((prev) => [
        ...prev,
        {
          id: tabId,
          kind: 'file',
          path,
          title,
          content: '',
          savedContent: '',
          etag: null,
          dirty: false,
          loading: true,
          targetLine: line ?? null,
        },
      ]);
      setActiveTabId(tabId);

      try {
        const res = await filesApi.read(projectId, path);
        setTabs((prev) =>
          prev.map((t) =>
            t.id === tabId
              ? {
                  ...t,
                  content: res.content,
                  savedContent: res.content,
                  etag: res.etag,
                  dirty: false,
                  loading: false,
                  binary: false,
                  tooLarge: false,
                  error: null,
                  changedByAgent: false,
                }
              : t,
          ),
        );
      } catch (err) {
        const isBinary = isApiError(err) && err.code === 'BINARY_FILE';
        const isTooLarge =
          isApiError(err) &&
          err.code === 'VALIDATION_FAILED' &&
          err.message.toLowerCase().includes('too large');
        setTabs((prev) =>
          prev.map((t) =>
            t.id === tabId
              ? {
                  ...t,
                  loading: false,
                  binary: isBinary,
                  tooLarge: isTooLarge,
                  error: isBinary || isTooLarge ? null : isApiError(err) ? err.message : 'Failed to open file',
                }
              : t,
          ),
        );
      }
    },
    [projectId, tabs, setDockOpen],
  );

  const reloadTabFromServer = useCallback(
    async (tabId: string) => {
      const target = tabs.find((t) => t.id === tabId);
      if (!target || target.kind !== 'file') return;
      setTabs((prev) => prev.map((t) => (t.id === tabId ? { ...t, loading: true, error: null } : t)));
      try {
        const res = await filesApi.read(projectId, target.path);
        setTabs((prev) =>
          prev.map((t) =>
            t.id === tabId
              ? {
                  ...t,
                  content: res.content,
                  savedContent: res.content,
                  etag: res.etag,
                  dirty: false,
                  loading: false,
                  changedByAgent: false,
                }
              : t,
          ),
        );
      } catch (err) {
        setTabs((prev) =>
          prev.map((t) =>
            t.id === tabId
              ? {
                  ...t,
                  loading: false,
                  error: isApiError(err) ? err.message : 'Failed to reload file',
                }
              : t,
          ),
        );
      }
    },
    [projectId, tabs],
  );

  const compareTabWithServer = useCallback(
    async (tabId: string) => {
      const target = tabs.find((t) => t.id === tabId);
      if (!target || target.kind !== 'file') return;
      try {
        const latest = await filesApi.read(projectId, target.path);
        const diffId = `diff:${target.path}`;
        const diffTab: EditorTab = {
          id: diffId,
          kind: 'diff',
          path: target.path,
          title: `${target.title} (diff)`,
          content: '',
          savedContent: '',
          etag: null,
          dirty: false,
          diffOriginal: latest.content,
          diffModified: target.content,
          diffSubtitle: 'Left: server version · Right: your unsaved buffer',
        };
        setTabs((prev) => {
          const exists = prev.some((t) => t.id === diffId);
          return exists ? prev.map((t) => (t.id === diffId ? diffTab : t)) : [...prev, diffTab];
        });
        setActiveTabId(diffId);
      } catch (err) {
        addToast({
          title: 'Could not load server version for diff',
          description: isApiError(err) ? err.message : 'Unexpected error',
          variant: 'error',
        });
      }
    },
    [projectId, tabs, addToast],
  );

  const saveTab = useCallback(
    async (tabId: string, forceOverwrite = false) => {
      const tab = tabs.find((t) => t.id === tabId);
      if (!tab || tab.kind !== 'file' || tab.binary || tab.tooLarge) return;
      setSavingTabId(tabId);
      try {
        const meta = await filesApi.write({
          project_id: projectId,
          path: tab.path,
          content: tab.content,
          if_match: forceOverwrite ? null : tab.etag,
          create_only: false,
        });
        setTabs((prev) =>
          prev.map((t) =>
            t.id === tabId
              ? {
                  ...t,
                  savedContent: tab.content,
                  etag: meta.etag ?? t.etag,
                  dirty: false,
                  changedByAgent: false,
                }
              : t,
          ),
        );
        addToast({ title: 'Saved', description: tab.path, variant: 'success' });
        void queryClient.invalidateQueries({ queryKey: queryKeys.gitStatus(projectId) });
      } catch (err) {
        if (isApiError(err) && err.code === 'ETAG_MISMATCH') {
          setConflictState({ tabId, path: tab.path, requestId: err.requestId });
        } else {
          addToast({
            title: 'Save failed',
            description: isApiError(err) ? err.message : 'Unexpected error',
            requestId: isApiError(err) ? err.requestId : null,
            variant: 'error',
          });
        }
      } finally {
        setSavingTabId(null);
      }
    },
    [projectId, tabs, addToast, queryClient],
  );

  const closeTabImmediately = useCallback((tabId: string) => {
    setTabs((prev) => {
      const idx = prev.findIndex((t) => t.id === tabId);
      const next = prev.filter((t) => t.id !== tabId);
      setActiveTabId((cur) => {
        if (cur !== tabId) return cur;
        const fallback = next[Math.max(0, idx - 1)]?.id ?? tools[0] ?? null;
        if (fallback) markLoaded(fallback);
        return fallback;
      });
      return next;
    });
  }, [tools, markLoaded]);

  const handleCloseTab = useCallback(
    (tabId: string) => {
      const target = tabs.find((t) => t.id === tabId);
      if (target && target.kind === 'file' && target.dirty) {
        setClosingDirtyTab(target);
        return;
      }
      closeTabImmediately(tabId);
    },
    [tabs, closeTabImmediately],
  );

  const handleAgentFileChanged = useCallback(
    (changedPath: string) => {
      void queryClient.invalidateQueries({ queryKey: ['files', 'tree', projectId] });
      void queryClient.invalidateQueries({ queryKey: queryKeys.gitStatus(projectId) });

      const tabId = `file:${changedPath}`;
      const openTab = tabs.find((t) => t.id === tabId);
      if (!openTab) return;
      if (openTab.kind === 'image') {
        void queryClient.invalidateQueries({
          queryKey: queryKeys.fileContent(projectId, changedPath),
        });
        return;
      }
      if (!openTab.dirty) {
        void reloadTabFromServer(tabId);
      } else {
        setTabs((prev) =>
          prev.map((t) => (t.id === tabId ? { ...t, changedByAgent: true } : t)),
        );
      }
    },
    [projectId, queryClient, tabs, reloadTabFromServer],
  );

  if (projectQuery.isPending) {
    return <LoadingState label="Loading project…" />;
  }
  if (isApiError(projectQuery.error) && projectQuery.error.status === 404) {
    return <NotFoundPage />;
  }
  if (projectQuery.error) {
    return (
      <div className="p-6">
        <ErrorState error={projectQuery.error} onRetry={() => void projectQuery.refetch()} />
      </div>
    );
  }

  const project = projectQuery.data;
  const activeTab = tabs.find((t) => t.id === activeTabId) ?? null;

  const selectPanel = (id: string) => {
    markLoaded(id);
    setActiveTabId(id);
  };

  const closePanel = (id: string) => {
    if (tabs.some((t) => t.id === id)) {
      handleCloseTab(id);
      return;
    }
    const remaining = tools.filter((t) => t !== id);
    setTools(remaining);
    setLoaded((prev) => prev.filter((t) => t !== id));
    if (activeTabId === id) selectPanel(remaining[0] ?? tabs[0]?.id ?? '');
  };

  // Drag the divider (or use the arrow keys on it) to resize the right panel.
  const startResize = (e: ReactPointerEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = dock.width;
    const onMove = (move: PointerEvent) => setDockWidth(startWidth + startX - move.clientX);
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      document.body.style.userSelect = '';
    };
    document.body.style.userSelect = 'none';
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  return (
    <div className="relative flex h-full min-h-0 overflow-hidden">
      {/* Conversation: the centre of the window */}
      <section
        aria-label="Conversation"
        className={cn(
          'flex min-w-0 flex-1 flex-col lg:min-w-[360px]',
          dock.open && maximized && 'lg:hidden',
        )}
      >
        <header className="flex h-11 shrink-0 items-center justify-between gap-2 px-4">
          <div className="flex min-w-0 items-center gap-2 text-sm">
            <h1 className="shrink-0 truncate font-medium">{project.name}</h1>
            {sessionQuery.data && (
              <span className="truncate text-muted-foreground">
                {sessionQuery.data.title || 'Untitled'}
              </span>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <SocketStatusPill />
            <Button
              size="sm"
              variant={dock.open && activeTabId === 'changes' ? 'secondary' : 'ghost'}
              onClick={() => {
                setDockOpen(true);
                selectPanel('changes');
              }}
            >
              <GitBranch className="h-3.5 w-3.5" />
              Changes
            </Button>
            {!dock.open && (
              <Button
                size="icon"
                variant="ghost"
                aria-label="Show panel"
                onClick={() => setDockOpen(true)}
              >
                <PanelRightOpen className="h-4 w-4" />
              </Button>
            )}
          </div>
        </header>
        <div className="min-h-0 flex-1">
          <ChatPanel
            projectId={project.id}
            selectedSessionId={selectedSessionId}
            onSelectSession={handleSelectSession}
            onOpenFile={(p) => void openFile(p)}
            onOpenLink={openLink}
            onFileChanged={handleAgentFileChanged}
            fillWidth={dock.open}
          />
        </div>
      </section>

      {/* Right panel: files, changes, terminal and open files as tabs. Hidden, not
          unmounted, so the terminal keeps its connection and output. */}
      <button
        type="button"
        aria-label="Resize panel"
        onPointerDown={startResize}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft') setDockWidth(dock.width + 40);
          if (e.key === 'ArrowRight') setDockWidth(dock.width - 40);
        }}
        className={cn(
          'w-1 shrink-0 cursor-col-resize border-l border-border bg-transparent transition-colors hover:bg-primary/50 max-lg:hidden',
          (maximized || !dock.open) && 'hidden',
        )}
      />
      <section
        aria-label="Workspace panel"
        style={{ width: maximized ? '100%' : dock.width }}
        className={cn(
          'flex min-h-0 min-w-0 shrink-0 flex-col bg-background max-lg:absolute max-lg:inset-0 max-lg:z-20 max-lg:!w-full',
          !dock.open && 'hidden',
        )}
      >
        <DockTabStrip
          tools={tools}
          editorTabs={tabs}
          activeId={activeTabId}
          maximized={maximized}
          onSelect={selectPanel}
          onClose={closePanel}
          onAddTool={showTool}
          changes={gitStatus.data}
          onOpenMenu={() => void gitStatus.refetch()}
          onToggleMaximized={() => setMaximized((m) => !m)}
          onHide={() => setDockOpen(false)}
        />
        <div className="min-h-0 flex-1 overflow-hidden">
          {loaded.includes('files') && (
            <div className={cn('h-full', activeTabId !== 'files' && 'hidden')}>
              <FileTreePane
                projectId={project.id}
                activePath={null}
                onOpenFile={(p) => void openFile(p)}
                onFileRenamed={(fromPath, toPath) => {
                  setTabs((prev) =>
                    prev.map((t) =>
                      t.path === fromPath
                        ? {
                            ...t,
                            id: t.kind === 'diff' ? t.id : `file:${toPath}`,
                            path: toPath,
                            title: toPath.split('/').pop() || toPath,
                          }
                        : t,
                    ),
                  );
                }}
                onFileDeleted={(deletedPath) => closeTabImmediately(`file:${deletedPath}`)}
              />
            </div>
          )}
          {loaded.includes('changes') && (
            <div className={cn('h-full', activeTabId !== 'changes' && 'hidden')}>
              <GitPanel
                project={project}
                onOpenFile={(p) => void openFile(p)}
                onRefreshTree={() =>
                  void queryClient.invalidateQueries({ queryKey: ['files', 'tree', project.id] })
                }
              />
            </div>
          )}
          {loaded.includes('terminal') && (
            <div className={cn('h-full', activeTabId !== 'terminal' && 'hidden')}>
              <TerminalPanel
                sessionId={selectedSessionId}
                onCreateSession={() =>
                  setSearchParams((prev) => {
                    const next = new URLSearchParams(prev);
                    next.set('new', '1');
                    return next;
                  })
                }
              />
            </div>
          )}
          {loaded.includes('preview') && (
            <div className={cn('h-full', activeTabId !== 'preview' && 'hidden')}>
              <LinkPreviewPane url={previewUrl} active={dock.open && activeTabId === 'preview'} onNavigate={setPreviewUrl} />
            </div>
          )}
          {activeTab && (
            <EditorTabsPane
              projectId={project.id}
              tabs={tabs}
              activeTabId={activeTabId}
              savingTabId={savingTabId}
              onChangeContent={(id, content) =>
                setTabs((prev) =>
                  prev.map((t) =>
                    t.id === id ? { ...t, content, dirty: content !== t.savedContent } : t,
                  ),
                )
              }
              onSaveTab={(id) => void saveTab(id, false)}
              onReloadFromServer={(id) => void reloadTabFromServer(id)}
              onCompareWithServer={(id) => void compareTabWithServer(id)}
            />
          )}
          {tools.length === 0 && tabs.length === 0 && (
            <p className="p-6 text-center text-xs text-muted-foreground">
              Use + to open changes, a browser, files or a terminal.
            </p>
          )}
        </div>
      </section>

      {/* ETag Conflict Dialog */}
      <EtagConflictDialog
        open={Boolean(conflictState)}
        filePath={conflictState?.path ?? ''}
        requestId={conflictState?.requestId}
        loading={conflictBusy}
        onCancel={() => setConflictState(null)}
        onReloadTheirs={async () => {
          if (!conflictState) return;
          setConflictBusy(true);
          await reloadTabFromServer(conflictState.tabId);
          setConflictBusy(false);
          setConflictState(null);
        }}
        onOverwriteMine={async () => {
          if (!conflictState) return;
          setConflictBusy(true);
          await saveTab(conflictState.tabId, true);
          setConflictBusy(false);
          setConflictState(null);
        }}
        onViewDiff={async () => {
          if (!conflictState) return;
          setConflictBusy(true);
          await compareTabWithServer(conflictState.tabId);
          setConflictBusy(false);
          setConflictState(null);
        }}
      />

      {/* Dirty tab close warning */}
      <ConfirmDialog
        open={Boolean(closingDirtyTab)}
        onOpenChange={(o) => !o && setClosingDirtyTab(null)}
        title={`Discard unsaved changes in "${closingDirtyTab?.title ?? ''}"?`}
        description="Your edits have not been saved to disk. Closing this tab will discard them."
        confirmLabel="Discard & close"
        destructive
        onConfirm={() => {
          if (closingDirtyTab) closeTabImmediately(closingDirtyTab.id);
          setClosingDirtyTab(null);
        }}
      />

      {/* Dirty page leave warning */}
      <ConfirmDialog
        open={blocker.state === 'blocked'}
        onOpenChange={(o) => {
          if (!o && blocker.state === 'blocked') blocker.reset();
        }}
        title="You have unsaved editor changes"
        description="Leaving this project page will discard your unsaved edits."
        confirmLabel="Leave page"
        cancelLabel="Stay"
        destructive
        onConfirm={() => {
          if (blocker.state === 'blocked') blocker.proceed();
        }}
      />
    </div>
  );
}
