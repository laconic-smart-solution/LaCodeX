import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowDown,
  Bot,
  ChevronDown,
  ChevronRight,
  FileCode2,
  Folder,
  FolderOpen,
  GitBranch,
  GitCompareArrows,
  Laptop,
  PanelLeft,
  Pause,
  RefreshCw,
  Send,
  ShieldAlert,
  Square,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  type FormEvent,
  type KeyboardEvent,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useParams } from 'react-router';
import { isApiError } from '@/api/client';
import { sessionsApi } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
import type { SessionStatus } from '@/api/types';
import { EmptyState } from '@/components/shared/EmptyState';
import { ErrorState } from '@/components/shared/ErrorState';
import { LoadingState } from '@/components/shared/LoadingState';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { SelectNative } from '@/components/ui/select-native';
import { Textarea } from '@/components/ui/textarea';
import { ApprovalDialog } from '@/features/approvals/ApprovalDialog';
import { ChatEventItem } from '@/features/chat/ChatEventItem';
import { cn, formatBytes, formatEstimatedUsd } from '@/lib/utils';
import {
  getDesktop,
  type LocalGitChange,
  type LocalPermissionMode,
  type LocalTreeNode,
} from '@/platform/desktop';
import type { SessionEventEnvelope } from '@/realtime/types';
import { buildTimeline, useSessionEventsStore } from '@/stores/sessionEvents';
import { useUiStore } from '@/stores/ui';

const MonacoCodeEditor = lazy(() =>
  import('@/features/editor/MonacoPane').then((m) => ({ default: m.MonacoCodeEditor })),
);
const MonacoDiffView = lazy(() =>
  import('@/features/editor/MonacoPane').then((m) => ({ default: m.MonacoDiffView })),
);

const MAX_PROMPT_LENGTH = 100_000;

const PERMISSION_MODES: Array<{ value: LocalPermissionMode; label: string }> = [
  { value: 'default', label: 'Default' },
  { value: 'acceptEdits', label: 'Accept Edits' },
  { value: 'plan', label: 'Plan (read-only)' },
];

function sanitizeMode(raw: string | undefined): LocalPermissionMode {
  if (raw === 'acceptEdits' || raw === 'plan') return raw;
  return 'default';
}

function TreeRow({
  node,
  depth,
  selectedPath,
  expanded,
  onToggleDir,
  onSelectFile,
}: {
  node: LocalTreeNode;
  depth: number;
  selectedPath: string | null;
  expanded: Record<string, boolean>;
  onToggleDir: (path: string) => void;
  onSelectFile: (path: string) => void;
}) {
  const isDir = node.type === 'directory';
  const isOpen = expanded[node.path] ?? depth === 0;
  const isSelected = selectedPath === node.path;

  return (
    <div>
      <button
        type="button"
        onClick={() => (isDir ? onToggleDir(node.path) : onSelectFile(node.path))}
        style={{ paddingLeft: `${depth * 12 + 8}px` }}
        className={cn(
          'flex h-7 w-full items-center gap-1.5 rounded-md pr-2 text-left text-xs transition-colors cursor-pointer',
          isSelected
            ? 'bg-accent text-foreground font-medium'
            : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
        )}
      >
        {isDir ? (
          <>
            {isOpen ? (
              <ChevronDown className="h-3 w-3 shrink-0" />
            ) : (
              <ChevronRight className="h-3 w-3 shrink-0" />
            )}
            {isOpen ? (
              <FolderOpen className="h-3.5 w-3.5 shrink-0 text-amber-400/90" />
            ) : (
              <Folder className="h-3.5 w-3.5 shrink-0 text-amber-400/90" />
            )}
          </>
        ) : (
          <>
            <span className="w-3 shrink-0" />
            <FileCode2 className="h-3.5 w-3.5 shrink-0 text-sky-400/80" />
          </>
        )}
        <span className="truncate">{node.name}</span>
      </button>
      {isDir && isOpen && node.children && (
        <div>
          {node.children.map((child) => (
            <TreeRow
              key={child.path || child.name}
              node={child}
              depth={depth + 1}
              selectedPath={selectedPath}
              expanded={expanded}
              onToggleDir={onToggleDir}
              onSelectFile={onSelectFile}
            />
          ))}
        </div>
      )}
    </div>
  );
}

type InspectorState =
  | { kind: 'empty' }
  | { kind: 'file'; path: string; content: string; size: number; sensitive: boolean }
  | { kind: 'diff'; path: string; original: string; modified: string; rawDiff: string }
  | { kind: 'error'; path: string; message: string };

export function LocalSessionPage() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const queryClient = useQueryClient();
  const addToast = useUiStore((s) => s.addToast);

  const localAgent = getDesktop()?.localAgent;

  const ensureSession = useSessionEventsStore((s) => s.ensureSession);
  const ingestEvent = useSessionEventsStore((s) => s.ingestEvent);
  const resolveApprovalLocally = useSessionEventsStore((s) => s.resolveApprovalLocally);
  const stream = useSessionEventsStore((s) => (sessionId ? s.sessions[sessionId] : undefined));

  const [hostState, setHostState] = useState<'idle' | 'connecting' | 'connected' | 'disconnected' | 'error'>('idle');
  const [hostError, setHostError] = useState<string | null>(null);
  const [prompt, setPrompt] = useState('');
  const [submittingApproval, setSubmittingApproval] = useState(false);

  // Left Explorer state
  const [explorerOpen, setExplorerOpen] = useState(true);
  const [explorerTab, setExplorerTab] = useState<'files' | 'changes'>('files');
  const [treeRoot, setTreeRoot] = useState<LocalTreeNode | null>(null);
  const [treeLoading, setTreeLoading] = useState(false);
  const [treeError, setTreeError] = useState<string | null>(null);
  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>({});
  const [gitInfo, setGitInfo] = useState<{ isRepo: boolean; branch: string; files: LocalGitChange[] } | null>(null);

  // Centre Inspector state
  const [inspector, setInspector] = useState<InspectorState>({ kind: 'empty' });
  const [inspectorLoading, setInspectorLoading] = useState(false);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);

  // Chat scroll tracking
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [stickToBottom, setStickToBottom] = useState(true);

  // Sequence & de-duplication for local events
  const seenEventIdsRef = useRef<Set<string>>(new Set());
  const localSeqRef = useRef(0);
  const hydratedSessionRef = useRef<string | null>(null);
  const startedHostRef = useRef<string | null>(null);

  const sessionQuery = useQuery({
    queryKey: queryKeys.session(sessionId ?? ''),
    queryFn: () => sessionsApi.get(sessionId!),
    enabled: Boolean(sessionId),
  });

  const session = sessionQuery.data;
  const projectFolder = session?.local_folder ?? '';

  // Refresh local file tree and git status
  const refreshWorkspace = useCallback(async () => {
    if (!localAgent || !projectFolder) return;
    setTreeLoading(true);
    setTreeError(null);
    try {
      const [treeRes, gitRes] = await Promise.all([
        localAgent.listFiles(projectFolder),
        localAgent.gitChanges(projectFolder),
      ]);
      setTreeRoot(treeRes.root);
      setGitInfo(gitRes);
    } catch (err) {
      setTreeError(err instanceof Error ? err.message : 'Unable to read local project folder.');
    } finally {
      setTreeLoading(false);
    }
  }, [localAgent, projectFolder]);

  const openLocalFile = useCallback(
    async (relPath: string) => {
      if (!localAgent || !projectFolder) return;
      const normalized = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
      setSelectedPath(normalized);
      setInspectorLoading(true);
      try {
        const res = await localAgent.readFile(projectFolder, normalized);
        setInspector({
          kind: 'file',
          path: res.path,
          content: res.content,
          size: res.size,
          sensitive: res.sensitive,
        });
      } catch (err) {
        setInspector({
          kind: 'error',
          path: normalized,
          message: err instanceof Error ? err.message : 'Unable to read file.',
        });
      } finally {
        setInspectorLoading(false);
      }
    },
    [localAgent, projectFolder],
  );

  const openLocalDiff = useCallback(
    async (relPath: string) => {
      if (!localAgent || !projectFolder) return;
      const normalized = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
      setSelectedPath(normalized);
      setInspectorLoading(true);
      try {
        const res = await localAgent.gitDiff(projectFolder, normalized);
        setInspector({
          kind: 'diff',
          path: normalized,
          original: res.original ?? '',
          modified: res.modified ?? '',
          rawDiff: res.diff,
        });
      } catch (err) {
        setInspector({
          kind: 'error',
          path: normalized,
          message: err instanceof Error ? err.message : 'Unable to load git diff.',
        });
      } finally {
        setInspectorLoading(false);
      }
    },
    [localAgent, projectFolder],
  );

  // Hydrate persisted event history from backend when session changes
  useEffect(() => {
    if (!sessionId || !session) return;
    if (hydratedSessionRef.current === sessionId) return;
    hydratedSessionRef.current = sessionId;
    seenEventIdsRef.current = new Set();
    localSeqRef.current = 0;

    ensureSession(sessionId, session.status as SessionStatus);

    let active = true;
    sessionsApi
      .events(sessionId, 0, 500)
      .then((rows) => {
        if (!active) return;
        for (const row of rows) {
          seenEventIdsRef.current.add(row.event_id);
          const clientEventId =
            typeof (row.data as { client_event_id?: unknown })?.client_event_id === 'string'
              ? String((row.data as { client_event_id: string }).client_event_id)
              : null;
          if (clientEventId) seenEventIdsRef.current.add(clientEventId);

          if (typeof row.sequence === 'number') {
            localSeqRef.current = Math.max(localSeqRef.current, row.sequence);
          }
          const envelope: SessionEventEnvelope = {
            event_id: row.event_id,
            session_id: row.session_id,
            sequence: row.sequence,
            type: row.type,
            data: row.data,
            created_at: row.created_at,
            ephemeral: row.ephemeral,
          };
          ingestEvent(envelope);
        }
      })
      .catch(() => {
        // Non-fatal: live events still stream from local host
      });

    return () => {
      active = false;
    };
  }, [sessionId, session, ensureSession, ingestEvent]);

  // Connect / start local Electron utilityProcess host
  const connectLocalHost = useCallback(async () => {
    if (!localAgent || !session || !session.local_folder) return;
    setHostState('connecting');
    setHostError(null);
    const res = await localAgent.startSession({
      sessionId: session.id,
      projectFolder: session.local_folder,
      model: session.model,
      permissionMode: sanitizeMode(session.permission_mode),
      allowAcceptEdits: true,
      deviceId: session.device_id ?? undefined,
    });
    if (!res.ok) {
      setHostState('error');
      setHostError(res.error);
      return;
    }
    setHostState('connected');
    void refreshWorkspace();
  }, [localAgent, session, refreshWorkspace]);

  useEffect(() => {
    if (!localAgent || !session || session.location !== 'local' || !session.local_folder) return;
    if (startedHostRef.current === session.id) return;
    startedHostRef.current = session.id;
    let cancelled = false;

    const folder = session.local_folder;
    Promise.all([localAgent.listFiles(folder), localAgent.gitChanges(folder)])
      .then(([treeRes, gitRes]) => {
        if (cancelled) return;
        setTreeRoot(treeRes.root);
        setGitInfo(gitRes);
        setTreeError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setTreeError(err instanceof Error ? err.message : 'Unable to read local project folder.');
      });

    if (session.status !== 'STOPPED') {
      localAgent
        .startSession({
          sessionId: session.id,
          projectFolder: folder,
          model: session.model,
          permissionMode: sanitizeMode(session.permission_mode),
          allowAcceptEdits: true,
          deviceId: session.device_id ?? undefined,
        })
        .then((res) => {
          if (cancelled) return;
          if (!res.ok) {
            setHostState('error');
            setHostError(res.error);
          } else {
            setHostState('connected');
            setHostError(null);
          }
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          setHostState('error');
          setHostError(err instanceof Error ? err.message : 'Failed to start local host.');
        });
    }

    return () => {
      cancelled = true;
    };
  }, [localAgent, session]);

  // Subscribe to Main Process local agent events & host state
  useEffect(() => {
    if (!localAgent || !sessionId) return;

    const unsubEvent = localAgent.onEvent((raw) => {
      if (!raw || raw.session_id !== sessionId) return;

      if (raw.type === 'text_delta' || raw.ephemeral) {
        ingestEvent({
          event_id: raw.event_id,
          session_id: raw.session_id,
          sequence: null,
          type: raw.type,
          data: raw.data,
          created_at: raw.created_at,
          ephemeral: true,
        });
        return;
      }

      if (seenEventIdsRef.current.has(raw.event_id)) return;
      seenEventIdsRef.current.add(raw.event_id);

      const storeSeq = useSessionEventsStore.getState().sessions[sessionId]?.lastSequence ?? 0;
      const nextSeq = Math.max(storeSeq, localSeqRef.current) + 1;
      localSeqRef.current = nextSeq;

      ingestEvent({
        event_id: raw.event_id,
        session_id: raw.session_id,
        sequence: nextSeq,
        type: raw.type,
        data: raw.data,
        created_at: raw.created_at,
      });

      if (
        raw.type === 'file_changed' ||
        raw.type === 'session_completed' ||
        raw.type === 'tool_result'
      ) {
        void refreshWorkspace();
      }
    });

    const unsubState = localAgent.onState((st) => {
      if (st.sessionId !== sessionId) return;
      if (st.state === 'connected') {
        setHostState('connected');
        setHostError(null);
      } else if (st.state === 'error') {
        setHostState('error');
        setHostError(st.error || 'Local agent host reported an error.');
      } else {
        setHostState('disconnected');
      }
    });

    return () => {
      unsubEvent();
      unsubState();
    };
  }, [localAgent, sessionId, ingestEvent, refreshWorkspace]);

  const timeline = useMemo(
    () => buildTimeline(stream?.events ?? [], stream?.streamingBuffers ?? {}),
    [stream?.events, stream?.streamingBuffers],
  );

  // Auto-scroll chat
  useEffect(() => {
    if (!stickToBottom) return;
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [timeline, stickToBottom]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    setStickToBottom(distance < 80);
  };

  const pendingApprovals = useMemo(
    () => Object.values(stream?.pendingApprovals ?? {}),
    [stream?.pendingApprovals],
  );
  const activeApproval = pendingApprovals[0] ?? null;

  const updateModeMutation = useMutation({
    mutationFn: async (mode: LocalPermissionMode) => {
      if (!sessionId) return;
      if (localAgent) {
        await localAgent.setPermissionMode(sessionId, mode);
      }
      return sessionsApi.update(sessionId, { permission_mode: mode });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.session(sessionId ?? '') });
    },
    onError: (err) => {
      addToast({
        title: 'Could not change permission mode',
        description: isApiError(err) ? err.message : 'Unexpected error',
        variant: 'error',
      });
    },
  });

  const stopMutation = useMutation({
    mutationFn: async () => {
      if (!sessionId) return;
      if (localAgent) await localAgent.stop(sessionId);
      return sessionsApi.stop(sessionId);
    },
    onSuccess: () => {
      setHostState('disconnected');
      void queryClient.invalidateQueries({ queryKey: queryKeys.session(sessionId ?? '') });
      void queryClient.invalidateQueries({ queryKey: ['sessions'] });
      addToast({ title: 'Local session stopped', variant: 'default' });
    },
    onError: (err) => {
      addToast({
        title: 'Could not stop session',
        description: isApiError(err) ? err.message : 'Unexpected error',
        variant: 'error',
      });
    },
  });

  const handleSend = async (e?: FormEvent) => {
    e?.preventDefault();
    const content = prompt.trim();
    if (!content || !sessionId || !localAgent || hostState !== 'connected') return;
    setPrompt('');
    setStickToBottom(true);
    const res = await localAgent.sendPrompt(sessionId, content);
    if (!res.ok) {
      setPrompt(content);
      addToast({
        title: 'Could not send prompt',
        description: res.error || 'Local agent host is not ready.',
        variant: 'error',
      });
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSend();
    }
  };

  const handleDecideApproval = async (
    approvalId: string,
    decision: 'approve' | 'deny',
    message?: string,
  ) => {
    if (!sessionId || !localAgent) return;
    setSubmittingApproval(true);
    try {
      const res = await localAgent.decideApproval(sessionId, approvalId, decision, message);
      if (res.ok) {
        resolveApprovalLocally(sessionId, approvalId);
      } else {
        addToast({
          title: 'Could not submit approval decision',
          description: res.error || 'Unexpected error',
          variant: 'error',
        });
      }
    } finally {
      setSubmittingApproval(false);
    }
  };

  const handleInterrupt = async () => {
    if (!sessionId || !localAgent) return;
    await localAgent.interrupt(sessionId);
  };

  if (!sessionId) {
    return <EmptyState icon={<Laptop className="h-8 w-8" />} title="No local session selected" />;
  }

  if (sessionQuery.isPending) {
    return <LoadingState label="Loading local session…" />;
  }

  if (sessionQuery.error || !session) {
    return (
      <ErrorState
        error={sessionQuery.error ?? new Error('Session not found')}
        onRetry={() => void sessionQuery.refetch()}
      />
    );
  }

  const effectiveStatus: SessionStatus = stream?.status ?? (session.status as SessionStatus);
  const isRunning = effectiveStatus === 'RUNNING' || effectiveStatus === 'INITIALIZING';
  const isStopped = effectiveStatus === 'STOPPED';
  const changedCount = gitInfo?.files.length ?? 0;

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      {/* Top Bar */}
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-card/70 px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            onClick={() => setExplorerOpen((o) => !o)}
            aria-label={explorerOpen ? 'Hide files sidebar' : 'Show files sidebar'}
          >
            <PanelLeft className="h-4 w-4" />
          </Button>
          <Badge variant="info" className="gap-1">
            <Laptop className="h-3 w-3" />
            On this computer
          </Badge>
          <h1 className="truncate font-display text-sm font-semibold text-foreground">
            {session.title || 'Local session'}
          </h1>
          {projectFolder && (
            <span
              title={projectFolder}
              className="hidden max-w-xs truncate rounded bg-muted px-2 py-0.5 font-mono text-[11px] text-muted-foreground lg:inline-block"
            >
              {projectFolder}
            </span>
          )}
          <StatusBadge status={effectiveStatus} />
          {localAgent && (
            <span
              className={cn(
                'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium',
                hostState === 'connected'
                  ? 'bg-emerald-500/15 text-emerald-400'
                  : hostState === 'connecting'
                    ? 'bg-sky-500/15 text-sky-400'
                    : 'bg-muted text-muted-foreground',
              )}
            >
              {hostState === 'connected' ? (
                <Wifi className="h-3 w-3" />
              ) : (
                <WifiOff className="h-3 w-3" />
              )}
              {hostState === 'connected'
                ? 'Local host connected'
                : hostState === 'connecting'
                  ? 'Starting local host…'
                  : hostState === 'error'
                    ? 'Host error'
                    : 'Disconnected'}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <Badge variant="outline" className="font-mono text-[11px]">
            {session.model}
          </Badge>
          {stream && (stream.totalInputTokens > 0 || stream.totalOutputTokens > 0) && (
            <span className="hidden font-mono text-[11px] text-muted-foreground xl:inline">
              {stream.totalInputTokens + stream.totalOutputTokens} tok ·{' '}
              {formatEstimatedUsd(stream.totalEstimatedCostUsd)}
            </span>
          )}
          <SelectNative
            aria-label="Permission mode"
            value={sanitizeMode(session.permission_mode)}
            onChange={(e) => updateModeMutation.mutate(e.target.value as LocalPermissionMode)}
            disabled={!localAgent || isStopped || updateModeMutation.isPending}
            className="h-7 w-36 text-xs"
          >
            {PERMISSION_MODES.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </SelectNative>

          {localAgent && hostState !== 'connected' && !isStopped && (
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs"
              onClick={() => void connectLocalHost()}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Reconnect
            </Button>
          )}
          {localAgent && isRunning && hostState === 'connected' && (
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs"
              onClick={() => void handleInterrupt()}
            >
              <Pause className="h-3.5 w-3.5" />
              Interrupt
            </Button>
          )}
          {!isStopped && (
            <Button
              size="sm"
              variant="destructive"
              className="h-7 text-xs"
              disabled={stopMutation.isPending}
              onClick={() => stopMutation.mutate()}
            >
              <Square className="h-3.5 w-3.5" />
              Stop
            </Button>
          )}
        </div>
      </header>

      {/* Banners for browser-only viewing or host errors */}
      {!localAgent && (
        <div className="flex items-center gap-2 border-b border-border bg-muted/60 px-4 py-2 text-xs text-muted-foreground">
          <Laptop className="h-4 w-4 shrink-0 text-primary" />
          <span>
            Viewing synced history of an <strong>On this computer</strong> session. Open this
            session in Laconic Desktop on the registered computer to browse files or continue
            running Claude Code.
          </span>
        </div>
      )}

      {hostError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 border-b border-destructive/40 bg-destructive/10 px-4 py-2 text-xs text-destructive"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{hostError}</span>
          </div>
          {localAgent && !isStopped && (
            <Button
              size="sm"
              variant="outline"
              className="h-6 text-xs"
              onClick={() => void connectLocalHost()}
            >
              Retry
            </Button>
          )}
        </div>
      )}

      {/* 3-Pane Cursor-style Agentic Workspace */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left Pane: Files & Changes */}
        {explorerOpen && localAgent && (
          <aside className="flex w-64 shrink-0 flex-col border-r border-border bg-card/40">
            <div className="flex items-center justify-between border-b border-border px-2 py-1.5">
              <div className="flex gap-1">
                <button
                  type="button"
                  onClick={() => setExplorerTab('files')}
                  className={cn(
                    'rounded-md px-2 py-1 text-xs font-medium cursor-pointer',
                    explorerTab === 'files'
                      ? 'bg-accent text-foreground'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  Files
                </button>
                <button
                  type="button"
                  onClick={() => setExplorerTab('changes')}
                  className={cn(
                    'flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium cursor-pointer',
                    explorerTab === 'changes'
                      ? 'bg-accent text-foreground'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  Changes
                  {changedCount > 0 && (
                    <span className="rounded-full bg-primary/20 px-1.5 text-[10px] text-primary">
                      {changedCount}
                    </span>
                  )}
                </button>
              </div>
              <Button
                variant="ghost"
                size="icon"
                className="h-6 w-6"
                onClick={() => void refreshWorkspace()}
                aria-label="Refresh files and git changes"
              >
                <RefreshCw className={cn('h-3.5 w-3.5', treeLoading && 'animate-spin')} />
              </Button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
              {treeError && (
                <p className="p-2 text-xs text-destructive">{treeError}</p>
              )}

              {explorerTab === 'files' && treeRoot && (
                <TreeRow
                  node={treeRoot}
                  depth={0}
                  selectedPath={selectedPath}
                  expanded={expandedDirs}
                  onToggleDir={(p) =>
                    setExpandedDirs((prev) => ({ ...prev, [p]: !(prev[p] ?? p === '') }))
                  }
                  onSelectFile={(p) => void openLocalFile(p)}
                />
              )}

              {explorerTab === 'changes' && (
                <div className="space-y-2 p-1">
                  {gitInfo?.isRepo ? (
                    <>
                      <div className="flex items-center gap-1.5 px-1 text-[11px] text-muted-foreground">
                        <GitBranch className="h-3.5 w-3.5" />
                        <span className="truncate font-mono">{gitInfo.branch}</span>
                      </div>
                      {gitInfo.files.length === 0 ? (
                        <p className="px-1 py-4 text-center text-xs text-muted-foreground">
                          Working tree is clean.
                        </p>
                      ) : (
                        <ul className="space-y-0.5">
                          {gitInfo.files.map((item) => (
                            <li key={`${item.status}-${item.path}`}>
                              <button
                                type="button"
                                onClick={() => void openLocalDiff(item.path)}
                                className={cn(
                                  'flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-xs cursor-pointer',
                                  selectedPath === item.path
                                    ? 'bg-accent text-foreground font-medium'
                                    : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
                                )}
                              >
                                <span className="w-5 shrink-0 font-mono text-[10px] font-semibold text-amber-400">
                                  {item.status.trim() || 'M'}
                                </span>
                                <span className="truncate">{item.path}</span>
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </>
                  ) : (
                    <p className="px-2 py-4 text-center text-xs text-muted-foreground">
                      This folder is not a Git repository.
                    </p>
                  )}
                </div>
              )}
            </div>
          </aside>
        )}

        {/* Centre Pane: File & Diff Viewer */}
        {localAgent && (
          <section className="flex min-w-0 flex-1 flex-col border-r border-border bg-background">
            {inspector.kind === 'empty' && !inspectorLoading && (
              <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-muted-foreground">
                <GitCompareArrows className="h-8 w-8 opacity-40" />
                <p className="text-sm font-medium text-foreground">Local file &amp; diff inspector</p>
                <p className="max-w-sm text-xs">
                  Select a file in the Files tab or a modified file in Changes to inspect code and
                  side-by-side diffs while Claude Code works.
                </p>
              </div>
            )}

            {inspectorLoading && <LoadingState label="Loading local file…" />}

            {!inspectorLoading && inspector.kind === 'error' && (
              <div className="p-6 text-xs text-destructive">
                <div className="font-mono font-medium">{inspector.path}</div>
                <p className="mt-1">{inspector.message}</p>
              </div>
            )}

            {!inspectorLoading && inspector.kind === 'file' && (
              <>
                <div className="flex items-center justify-between border-b border-border bg-card/50 px-3 py-1.5 text-xs">
                  <span className="truncate font-mono text-foreground">{inspector.path}</span>
                  <div className="flex items-center gap-2">
                    {inspector.sensitive && (
                      <Badge variant="warning" className="text-[10px]">
                        Sensitive file
                      </Badge>
                    )}
                    <span className="text-muted-foreground">{formatBytes(inspector.size)}</span>
                  </div>
                </div>
                <div className="min-h-0 flex-1">
                  <Suspense fallback={<LoadingState label="Loading editor…" />}>
                    <MonacoCodeEditor
                      path={inspector.path}
                      value={inspector.content}
                      readOnly
                      onChange={() => {}}
                      onSave={() => {}}
                    />
                  </Suspense>
                </div>
              </>
            )}

            {!inspectorLoading && inspector.kind === 'diff' && (
              <>
                <div className="flex items-center justify-between border-b border-border bg-card/50 px-3 py-1.5 text-xs">
                  <div className="flex items-center gap-2 truncate">
                    <GitCompareArrows className="h-3.5 w-3.5 text-primary" />
                    <span className="truncate font-mono text-foreground">{inspector.path}</span>
                    <Badge variant="secondary" className="text-[10px]">
                      HEAD ↔ Working copy
                    </Badge>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-6 text-xs"
                    onClick={() => void openLocalFile(inspector.path)}
                  >
                    Open file
                  </Button>
                </div>
                <div className="min-h-0 flex-1">
                  <Suspense fallback={<LoadingState label="Loading diff viewer…" />}>
                    <MonacoDiffView
                      path={inspector.path}
                      original={inspector.original}
                      modified={inspector.modified}
                    />
                  </Suspense>
                </div>
              </>
            )}
          </section>
        )}

        {/* Right Pane: Streaming Agent Chat */}
        <section
          className={cn(
            'relative flex min-h-0 flex-col bg-card/20',
            localAgent ? 'w-[420px] shrink-0 xl:w-[480px]' : 'flex-1',
          )}
        >
          {pendingApprovals.length > 0 && (
            <div className="flex items-center justify-between border-b border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs">
              <span className="flex items-center gap-1.5 font-medium text-amber-300">
                <ShieldAlert className="h-4 w-4" />
                {pendingApprovals.length} pending local tool approval
                {pendingApprovals.length > 1 ? 's' : ''}
              </span>
            </div>
          )}

          <div
            ref={scrollRef}
            onScroll={handleScroll}
            className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3"
          >
            {timeline.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-muted-foreground">
                <Bot className="h-8 w-8 opacity-40" />
                <p className="text-sm font-medium text-foreground">Ready on this computer</p>
                <p className="max-w-xs text-xs">
                  Ask Claude Code to inspect files, implement features, or run tests in{' '}
                  <span className="font-mono">{projectFolder || 'your folder'}</span>.
                </p>
              </div>
            ) : (
              timeline.map((item) => (
                <ChatEventItem
                  key={item.key}
                  item={item}
                  onOpenFile={localAgent ? (p) => void openLocalFile(p) : undefined}
                />
              ))
            )}
          </div>

          {!stickToBottom && (
            <Button
              size="icon"
              variant="secondary"
              className="absolute bottom-24 right-4 h-8 w-8 rounded-full shadow-md"
              onClick={() => {
                setStickToBottom(true);
                const el = scrollRef.current;
                if (el) el.scrollTop = el.scrollHeight;
              }}
              aria-label="Scroll to latest message"
            >
              <ArrowDown className="h-4 w-4" />
            </Button>
          )}

          <form onSubmit={(e) => void handleSend(e)} className="border-t border-border p-3">
            <div className="flex flex-col gap-2">
              <Textarea
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={handleKeyDown}
                maxLength={MAX_PROMPT_LENGTH}
                rows={3}
                placeholder={
                  !localAgent
                    ? 'Open in Laconic Desktop to send prompts to this local session…'
                    : isStopped
                      ? 'This session is stopped.'
                      : hostState !== 'connected'
                        ? 'Connecting to local Claude Code host…'
                        : 'Ask Claude Code to work on this local folder… (Enter to send)'
                }
                disabled={!localAgent || hostState !== 'connected' || isStopped || Boolean(activeApproval)}
                className="resize-none text-sm"
              />
              <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                <span>All model calls route via Laconic proxy · Local approvals enforced</span>
                <Button
                  type="submit"
                  size="sm"
                  disabled={
                    !prompt.trim() ||
                    !localAgent ||
                    hostState !== 'connected' ||
                    isStopped ||
                    Boolean(activeApproval)
                  }
                >
                  <Send className="h-3.5 w-3.5" />
                  Send
                </Button>
              </div>
            </div>
          </form>
        </section>
      </div>

      <ApprovalDialog
        approval={activeApproval}
        submitting={submittingApproval}
        onDecide={(id, decision, msg) => void handleDecideApproval(id, decision, msg)}
      />
    </div>
  );
}
