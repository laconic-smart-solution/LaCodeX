import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  FolderTree,
  GitBranch,
  MessageSquare,
  Search,
  Terminal as TerminalIcon,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link, useBlocker, useParams, useSearchParams } from 'react-router';
import { isApiError } from '@/api/client';
import { filesApi, projectsApi } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
import { ConfirmDialog } from '@/components/shared/ConfirmDialog';
import { ErrorState } from '@/components/shared/ErrorState';
import { LoadingState } from '@/components/shared/LoadingState';
import { NotFoundPage } from '@/components/shared/NotFoundPage';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ChatPanel } from '@/features/chat/ChatPanel';
import { type EditorTab, EditorTabsPane } from '@/features/editor/EditorTabsPane';
import { EtagConflictDialog } from '@/features/editor/EtagConflictDialog';
import { FileSearchPane } from '@/features/files/FileSearchPane';
import { FileTreePane } from '@/features/files/FileTreePane';
import { GitPanel } from '@/features/git/GitPanel';
import { TerminalPanel } from '@/features/terminal/TerminalPanel';
import { useUiStore } from '@/stores/ui';

export function ProjectIdePage() {
  const { projectId = '' } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const addToast = useUiStore((s) => s.addToast);

  const [tabs, setTabs] = useState<EditorTab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const [savingTabId, setSavingTabId] = useState<string | null>(null);
  const [closingDirtyTab, setClosingDirtyTab] = useState<EditorTab | null>(null);
  const [conflictState, setConflictState] = useState<{
    tabId: string;
    path: string;
    requestId?: string | null;
  } | null>(null);
  const [conflictBusy, setConflictBusy] = useState(false);

  const [leftTab, setLeftTab] = useState<'files' | 'search'>('files');
  const [rightTab, setRightTab] = useState<'chat' | 'git'>('chat');
  const [terminalOpen, setTerminalOpen] = useState(true);

  const selectedSessionId = searchParams.get('session');
  const handleSelectSession = useCallback(
    (sessionId: string) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set('session', sessionId);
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

  // Warn before in-app route navigation if dirty tabs exist
  const blocker = useBlocker(hasDirtyTabs);

  const openFile = useCallback(
    async (path: string, line?: number | null) => {
      const tabId = `file:${path}`;
      const existing = tabs.find((t) => t.id === tabId);
      if (existing) {
        setActiveTabId(tabId);
        if (line != null) {
          setTabs((prev) => prev.map((t) => (t.id === tabId ? { ...t, targetLine: line } : t)));
        }
        return;
      }

      const title = path.split('/').pop() || path;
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
    [projectId, tabs],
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
        return next[Math.max(0, idx - 1)]?.id ?? null;
      });
      return next;
    });
  }, []);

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

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      {/* Project IDE Subheader */}
      <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border bg-[color-mix(in_srgb,var(--background)_55%,transparent)] px-3 backdrop-blur-2xl">
        <div className="flex min-w-0 items-center gap-2">
          <Button asChild variant="ghost" size="xs">
            <Link to="/projects">
              <ArrowLeft className="h-3.5 w-3.5" />
              Projects
            </Link>
          </Button>
          <span className="text-muted-foreground">/</span>
          <h1 className="truncate font-display text-sm font-semibold">{project.name}</h1>
          <span className="hidden font-mono text-xs text-muted-foreground sm:inline">
            ({project.slug})
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <Button
            size="xs"
            variant={terminalOpen ? 'secondary' : 'outline'}
            onClick={() => setTerminalOpen((o) => !o)}
          >
            <TerminalIcon className="h-3.5 w-3.5" />
            Terminal
          </Button>
        </div>
      </div>

      {/* Main 3-Pane IDE + Bottom Terminal */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[240px_minmax(0,1fr)_380px] lg:grid-cols-[260px_minmax(0,1fr)_420px] overflow-hidden">
          {/* Left Pane: Files | Search */}
          <div className="flex min-h-0 flex-col border-b border-border md:border-b-0 md:border-r bg-sidebar backdrop-blur-2xl overflow-hidden">
            <Tabs
              value={leftTab}
              onValueChange={(v) => setLeftTab(v as 'files' | 'search')}
              className="flex h-full min-h-0 flex-col"
            >
              <TabsList className="mx-2 mt-2 grid grid-cols-2">
                <TabsTrigger value="files" className="gap-1">
                  <FolderTree className="h-3.5 w-3.5" />
                  Files
                </TabsTrigger>
                <TabsTrigger value="search" className="gap-1">
                  <Search className="h-3.5 w-3.5" />
                  Search
                </TabsTrigger>
              </TabsList>
              <TabsContent value="files" className="min-h-0 flex-1 overflow-hidden pt-1">
                <FileTreePane
                  projectId={project.id}
                  activePath={activeTab?.kind === 'file' ? activeTab.path : null}
                  onOpenFile={(p) => void openFile(p)}
                  onFileRenamed={(fromPath, toPath) => {
                    setTabs((prev) =>
                      prev.map((t) =>
                        t.path === fromPath
                          ? {
                              ...t,
                              id: t.kind === 'file' ? `file:${toPath}` : t.id,
                              path: toPath,
                              title: toPath.split('/').pop() || toPath,
                            }
                          : t,
                      ),
                    );
                    if (activeTabId === `file:${fromPath}`) {
                      setActiveTabId(`file:${toPath}`);
                    }
                  }}
                  onFileDeleted={(deletedPath) => {
                    const targetId = `file:${deletedPath}`;
                    closeTabImmediately(targetId);
                  }}
                />
              </TabsContent>
              <TabsContent value="search" className="min-h-0 flex-1 overflow-hidden pt-1">
                <FileSearchPane
                  projectId={project.id}
                  onSelectResult={(p, line) => void openFile(p, line)}
                />
              </TabsContent>
            </Tabs>
          </div>

          {/* Centre Pane: Monaco Editor & Diff Tabs */}
          <div className="min-h-0 min-w-0 overflow-hidden bg-[#080a17]">
            <EditorTabsPane
              projectId={project.id}
              tabs={tabs}
              activeTabId={activeTabId}
              savingTabId={savingTabId}
              onSelectTab={setActiveTabId}
              onCloseTab={handleCloseTab}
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
          </div>

          {/* Right Pane: Chat | Git */}
          <div className="flex min-h-0 flex-col border-t border-border md:border-l md:border-t-0 bg-sidebar backdrop-blur-2xl overflow-hidden">
            <Tabs
              value={rightTab}
              onValueChange={(v) => setRightTab(v as 'chat' | 'git')}
              className="flex h-full min-h-0 flex-col"
            >
              <TabsList className="mx-2 mt-2 grid grid-cols-2">
                <TabsTrigger value="chat" className="gap-1">
                  <MessageSquare className="h-3.5 w-3.5" />
                  Chat
                </TabsTrigger>
                <TabsTrigger value="git" className="gap-1">
                  <GitBranch className="h-3.5 w-3.5" />
                  Git
                </TabsTrigger>
              </TabsList>
              <TabsContent value="chat" className="min-h-0 flex-1 overflow-hidden pt-1">
                <ChatPanel
                  projectId={project.id}
                  selectedSessionId={selectedSessionId}
                  onSelectSession={handleSelectSession}
                  onOpenFile={(p) => void openFile(p)}
                  onFileChanged={handleAgentFileChanged}
                />
              </TabsContent>
              <TabsContent value="git" className="min-h-0 flex-1 overflow-hidden pt-1">
                <GitPanel
                  project={project}
                  onOpenFile={(p) => void openFile(p)}
                  onRefreshTree={() =>
                    void queryClient.invalidateQueries({ queryKey: ['files', 'tree', project.id] })
                  }
                />
              </TabsContent>
            </Tabs>
          </div>
        </div>

        {/* Bottom Panel: Toggleable Terminal */}
        {terminalOpen && (
          <div className="h-56 shrink-0 border-t border-border">
            <TerminalPanel
              sessionId={selectedSessionId}
              onCreateSession={() => setRightTab('chat')}
            />
          </div>
        )}
      </div>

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
