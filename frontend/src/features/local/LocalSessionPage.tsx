import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowDown,
  ChevronDown,
  ChevronRight,
  FileCode2,
  Folder,
  FolderOpen,
  GitBranch,
  Laptop,
  PanelRightOpen,
  Pause,
  RefreshCw,
  Send,
  ShieldAlert,
} from 'lucide-react';
import {
  type FormEvent,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useNavigate, useParams } from 'react-router';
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
import {
  AttachButton,
  PendingAttachments,
} from '@/features/chat/attachments';
import { ChaptersMenu } from '@/features/chat/ChaptersMenu';
import { ChatTimeline } from '@/features/chat/ChatTimeline';
import { ModelSwitcher } from '@/features/chat/ModelPicker';
import { modelLabel } from '@/features/chat/models';
import { useSwitchModel } from '@/features/chat/useSwitchModel';
import { ImageLightbox } from '@/features/chat/ImageLightbox';
import { type PendingAttachment, safeFileName, useAttachments } from '@/features/chat/useAttachments';
import { useMessageActions } from '@/features/chat/useMessageActions';
import type { EditorTab } from '@/features/editor/EditorTabsPane';
import { imageMimeType } from '@/features/editor/fileTypes';
import { ChatPreviewProvider } from '@/features/preview/ChatPreviewContext';
import { LinkPreviewPane } from '@/features/preview/LinkPreviewPane';
import { DockTabStrip } from '@/features/projects/DockTabStrip';
import { TOOL_IDS, type ToolId, useToolKeys } from '@/features/projects/tools';
import { LocalTerminal } from '@/features/terminal/LocalTerminal';
import { cn, formatBytes, formatEstimatedUsd } from '@/lib/utils';
import {
  getDesktop,
  type ConnectorMatch,
  type DesktopLocalAgent,
  type LocalGitInfo,
  type LocalPermissionMode,
  type LocalTreeNode,
} from '@/platform/desktop';
import { checkCredit } from '@/features/usage/credit';
import { connectQuery } from './connectQuery';
import { peekFirstPrompt, takeFirstPrompt } from './firstPrompt';
import { mentionedServers } from './mentionedServers';
import { useLocalHistory } from './useLocalSessionEvents';
import { buildTimeline, useSessionEventsStore } from '@/stores/sessionEvents';
import { useSettingsStore } from '@/stores/settings';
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
  { value: 'auto', label: 'Auto (approve everything)' },
];

function sanitizeMode(raw: string | undefined): LocalPermissionMode {
  if (raw === 'acceptEdits' || raw === 'plan' || raw === 'auto') return raw;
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

const VIEWER_TAB = 'viewer';

type InspectorState =
  | { kind: 'empty' }
  | { kind: 'file'; path: string; content: string; size: number; sensitive: boolean }
  | { kind: 'image'; path: string; dataUrl: string; size: number }
  | { kind: 'diff'; path: string; original: string; modified: string; rawDiff: string }
  | { kind: 'error'; path: string; message: string };

/** Each chat's open panels, kept while the app runs: its terminal keeps running in the background. */
const openPanels = new Map<string, { tools: ToolId[]; active: string; previewUrl: string | null }>();

export function LocalSessionPage() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const addToast = useUiStore((s) => s.addToast);

  const localAgent = getDesktop()?.localAgent;

  const ensureSession = useSessionEventsStore((s) => s.ensureSession);
  useLocalHistory(sessionId);
  const resolveApprovalLocally = useSessionEventsStore((s) => s.resolveApprovalLocally);
  const stream = useSessionEventsStore((s) => (sessionId ? s.sessions[sessionId] : undefined));

  const [hostState, setHostState] = useState<'idle' | 'connecting' | 'connected' | 'disconnected' | 'error'>('idle');
  const [hostError, setHostError] = useState<string | null>(null);
  // A session made on the start page opens with its first message, sent once it is connected.
  const [first] = useState(() => peekFirstPrompt(sessionId));
  const [prompt, setPrompt] = useState(first?.content ?? '');
  const [pendingConnect, setPendingConnect] = useState<{
    content: string;
    files: Array<{ name: string; data: ArrayBuffer }>;
    query: string;
    matches: ConnectorMatch[];
  } | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [signingInName, setSigningInName] = useState('the service');
  // Older desktop builds ignore files, so the button only shows when they are supported.
  const canAttach = Boolean(localAgent?.attachments);
  const attach = useAttachments(canAttach, first?.items);
  const [submittingApproval, setSubmittingApproval] = useState(false);

  // Right panel state, shared with server sessions (same width and open/closed)
  const dock = useUiStore((s) => s.dock);
  const setDockOpen = useUiStore((s) => s.setDockOpen);
  const setDockWidth = useUiStore((s) => s.setDockWidth);
  const [maximized, setMaximized] = useState(false);
  const [panels] = useState(() => openPanels.get(sessionId ?? ''));
  const [tools, setTools] = useState<ToolId[]>(panels?.tools ?? ['files', 'changes']);
  const [activeTabId, setActiveTabId] = useState(panels?.active ?? 'files');
  const [previewUrl, setPreviewUrl] = useState<string | null>(panels?.previewUrl ?? null);
  useEffect(() => {
    if (!sessionId) return;
    // An opened file is not kept, so its tab falls back to the first panel.
    const active = activeTabId === VIEWER_TAB ? (tools[0] ?? '') : activeTabId;
    openPanels.set(sessionId, { tools, active, previewUrl });
  }, [sessionId, tools, activeTabId, previewUrl]);
  const [treeRoot, setTreeRoot] = useState<LocalTreeNode | null>(null);
  const [treeLoading, setTreeLoading] = useState(false);
  const [treeError, setTreeError] = useState<string | null>(null);
  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>({});
  const [gitInfo, setGitInfo] = useState<LocalGitInfo | null>(null);

  // Centre Inspector state
  const [inspector, setInspector] = useState<InspectorState>({ kind: 'empty' });
  const [inspectorLoading, setInspectorLoading] = useState(false);
  const [imagePreview, setImagePreview] = useState<{ src: string; alt: string } | null>(null);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);

  // Chat scroll tracking
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const [stickToBottom, setStickToBottom] = useState(true);

  const startedHostRef = useRef<{
    id: string;
    result: ReturnType<DesktopLocalAgent['startSession']>;
  } | null>(null);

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
      const raw = relPath.replace(/\\/g, '/');
      const root = projectFolder.replace(/\\/g, '/').replace(/\/+$/, '');
      const normalized = raw.toLowerCase().startsWith(`${root.toLowerCase()}/`)
        ? raw.slice(root.length + 1)
        : raw.replace(/^\/+/, '');
      setSelectedPath(normalized);
      setInspectorLoading(true);
      setActiveTabId(VIEWER_TAB);
      setDockOpen(true);
      try {
        if (imageMimeType(normalized)) {
          if (!localAgent.readImage) {
            setInspector({
              kind: 'error',
              path: normalized,
              message: 'This desktop build cannot preview images. Install the latest desktop app.',
            });
            return;
          }
          const image = await localAgent.readImage(projectFolder, normalized);
          setInspector({
            kind: 'image',
            path: image.path,
            dataUrl: image.dataUrl,
            size: image.size,
          });
          return;
        }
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
    [localAgent, projectFolder, setDockOpen],
  );

  const openLocalDiff = useCallback(
    async (relPath: string) => {
      if (!localAgent || !projectFolder) return;
      const normalized = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
      setSelectedPath(normalized);
      setInspectorLoading(true);
      setActiveTabId(VIEWER_TAB);
      setDockOpen(true);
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
    [localAgent, projectFolder, setDockOpen],
  );

  useEffect(() => {
    if (!sessionId || !session) return;
    ensureSession(sessionId, session.status as SessionStatus);
  }, [sessionId, session, ensureSession]);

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
      // Cached session data may be refreshed before startup resolves. Reattach
      // the effect to that same promise so the connected state is not lost.
      if (startedHostRef.current?.id !== session.id) {
        startedHostRef.current = {
          id: session.id,
          result: localAgent.startSession({
            sessionId: session.id,
            projectFolder: folder,
            model: session.model,
            permissionMode: sanitizeMode(session.permission_mode),
            allowAcceptEdits: true,
            deviceId: session.device_id ?? undefined,
          }),
        };
      }
      startedHostRef.current.result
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
      if (raw?.session_id !== sessionId) return;
      if (raw.type === 'file_changed' || raw.type === 'session_completed' || raw.type === 'tool_result') {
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
  }, [localAgent, sessionId, refreshWorkspace]);

  const timeline = useMemo(
    () => buildTimeline(stream?.events ?? [], stream?.streamingBuffers ?? {}, stream?.thinkingBuffers ?? {}),
    [stream?.events, stream?.streamingBuffers, stream?.thinkingBuffers],
  );

  // Auto-scroll chat
  useEffect(() => {
    if (!stickToBottom) return;
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [timeline, stickToBottom, sessionQuery.isPending]);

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

  const switchModel = useSwitchModel(sessionId, async (model) => {
    // Not running yet is fine: starting it uses the saved model.
    if (sessionId) await localAgent?.setModel?.(sessionId, model);
  });

  const handleSend = async (e?: FormEvent) => {
    e?.preventDefault();
    await sendMessage(prompt.trim(), attach.items);
  };

  const sendMessage = async (content: string, pending: PendingAttachment[]) => {
    if (!content && pending.length === 0) return;
    if (!sessionId || !localAgent || hostState !== 'connected' || signingIn || switchModel.isPending) return;
    setPrompt('');
    attach.clear();
    if (useSettingsStore.getState().scrollToBottomOnSend) setStickToBottom(true);
    // The agent runs on this computer, so ask the server about credit before starting a turn.
    if (content !== '/mcp' && !(await checkCredit())) {
      setPrompt(content);
      attach.setItems(pending);
      return;
    }
    const files = await Promise.all(
      pending.map(async (i) => ({
        name: safeFileName(i.file.name),
        data: await i.file.arrayBuffer(),
      })),
    );
    const wanted = localAgent.mcp?.connect ? connectQuery(content) : null;
    if (wanted && localAgent.mcp?.connect) {
      const matches = localAgent.mcp.search
        ? await localAgent.mcp.search(wanted)
        : /\btiktok\b/i.test(wanted)
          ? [{ id: 'tiktok', name: 'TikTok', serverName: 'tiktok', url: '', tier: 'builtin' as const, oneLiner: '' }]
          : [];
      if (matches.length === 0) {
        addToast({
          title: 'No connector found',
          description: `I could not find a connector for ${wanted}.`,
          variant: 'error',
        });
        setPrompt(content);
        attach.setItems(pending);
        return;
      }
      const servers = await localAgent.mcp.list();
      const ready = matches.find((match) => servers.some((server) => server.name === match.serverName));
      if (!ready) {
        setPendingConnect({ content, files, query: wanted, matches });
        return;
      }
      const signedIn = await finishMcpSignIn(sessionId, ready.serverName, ready.name);
      if (!signedIn) {
        setPrompt(content);
        attach.setItems(pending);
        return;
      }
    }
    if (content === '/mcp' && localAgent.mcp?.authorize) {
      const servers = await localAgent.mcp.list();
      for (const server of servers) {
        const signedIn = await finishMcpSignIn(sessionId, server.name);
        if (!signedIn) return;
      }
      addToast({
        title: servers.length ? 'Connections are ready' : 'No connections yet',
        variant: 'default',
      });
      return;
    }
    if (localAgent.mcp?.authorize) {
      const servers = await localAgent.mcp.list();
      for (const name of mentionedServers(
        content,
        servers.map((server) => server.name),
      )) {
        const signedIn = await finishMcpSignIn(sessionId, name);
        if (!signedIn) {
          setPrompt(content);
          attach.setItems(pending);
          return;
        }
      }
    }
    const res = await localAgent.sendPrompt(sessionId, content, files.length ? files : undefined);
    if (!res.ok) {
      setPrompt(content);
      attach.setItems(pending);
      addToast({
        title: 'Could not send prompt',
        description: res.error || 'Local agent host is not ready.',
        variant: 'error',
      });
    }
  };

  const sendFirstPrompt = useEffectEvent((id: string) => {
    const waiting = takeFirstPrompt(id);
    if (waiting) void sendMessage(waiting.content, waiting.items);
  });
  useEffect(() => {
    if (sessionId && hostState === 'connected') sendFirstPrompt(sessionId);
  }, [sessionId, hostState]);

  const finishMcpSignIn = async (id: string, name: string, title = name) => {
    if (!localAgent?.mcp?.authorize) return true;
    setSigningInName(title);
    setSigningIn(true);
    try {
      const signedIn = await localAgent.mcp.authorize(id, name);
      if (!signedIn.ok) {
        addToast({
          title: 'Could not finish sign-in',
          description: signedIn.error || 'The browser sign-in did not finish.',
          variant: 'error',
        });
        return false;
      }
      return true;
    } finally {
      setSigningIn(false);
    }
  };

  const approveConnect = async (connectorId: string) => {
    if (!sessionId || !localAgent?.mcp?.connect || !pendingConnect) return;
    const held = pendingConnect;
    const chosen = held.matches.find((match) => match.id === connectorId);
    setPendingConnect(null);
    const connected = await localAgent.mcp.connect(connectorId);
    if (!connected.ok) {
      setPrompt(held.content);
      addToast({
        title: `Could not connect ${chosen?.name || 'that service'}`,
        description: connected.error || 'The connection was not saved.',
        variant: 'error',
      });
      return;
    }
    const serverName = connected.name || chosen?.serverName || connectorId;
    const signedIn = await finishMcpSignIn(sessionId, serverName, connected.title || chosen?.name || serverName);
    if (!signedIn) {
      setPrompt(held.content);
      return;
    }
    if (localAgent.mcp?.authorize) {
      const servers = await localAgent.mcp.list();
      for (const name of mentionedServers(
        held.content,
        servers.map((server) => server.name),
      )) {
        const ready = await finishMcpSignIn(sessionId, name);
        if (!ready) {
          setPrompt(held.content);
          return;
        }
      }
    }
    const res = await localAgent.sendPrompt(sessionId, held.content, held.files.length ? held.files : undefined);
    if (!res.ok) {
      setPrompt(held.content);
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

  const terminal = getDesktop()?.terminal;
  const availableTools = terminal ? TOOL_IDS : TOOL_IDS.filter((tool) => tool !== 'terminal');
  const addTool = (tool: ToolId) => {
    setTools((prev) => (prev.includes(tool) ? prev : [...prev, tool]));
    setActiveTabId(tool);
    setDockOpen(true);
  };
  useToolKeys(addTool, localAgent ? availableTools : []);

  const stopFollowing = useCallback(() => setStickToBottom(false), []);
  // Claude's memory of a local chat is on this computer, so only the desktop app can fork it.
  const forkLocal = localAgent?.fork;
  const { actions, chapters, jumpTo } = useMessageActions({
    sessionId,
    title: session?.title,
    scrollRef,
    composerRef,
    stopFollowing,
    onAttach:
      canAttach && hostState === 'connected' && !signingIn && !activeApproval && session?.status !== 'STOPPED'
        ? attach.add
        : undefined,
    onFork:
      forkLocal && sessionId
        ? async (eventId, title) => {
            const forked = await forkLocal(sessionId, eventId, title);
            if (!forked.ok) throw new Error(forked.error);
            void queryClient.invalidateQueries({ queryKey: ['sessions'] });
            void navigate(`/local/${forked.sessionId}`);
          }
        : undefined,
  });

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

  const effectiveStatus: SessionStatus =
    session.status === 'STOPPED' ? 'STOPPED' : stream?.status ?? (session.status as SessionStatus);
  const isRunning = effectiveStatus === 'RUNNING' || effectiveStatus === 'INITIALIZING';
  const isStopped = effectiveStatus === 'STOPPED';
  const folderName = projectFolder.split(/[\\/]/).filter(Boolean).pop() || 'This computer';
  const showPanel = Boolean(localAgent) && dock.open;

  const viewerTabs: EditorTab[] =
    inspector.kind === 'empty'
      ? []
      : [
          {
            id: VIEWER_TAB,
            kind: inspector.kind === 'diff' ? 'diff' : 'file',
            path: inspector.path,
            title: inspector.path.split('/').pop() || inspector.path,
            content: '',
            savedContent: '',
            etag: null,
            dirty: false,
          },
        ];

  const closePanel = (id: string) => {
    if (id === VIEWER_TAB) {
      setInspector({ kind: 'empty' });
      setSelectedPath(null);
    } else {
      setTools((prev) => prev.filter((t) => t !== id));
      if (id === 'terminal') terminal?.close(sessionId);
    }
    if (activeTabId === id) setActiveTabId(tools.find((t) => t !== id) ?? '');
  };

  const openLink = (url: string) => {
    setPreviewUrl(url);
    addTool('preview');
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
    <ChatPreviewProvider
      onOpenFile={localAgent ? (p) => void openLocalFile(p) : undefined}
      onOpenLink={openLink}
    >
    <div className="relative flex h-full min-h-0 overflow-hidden">
      {/* Conversation: the centre of the window, laid out like a server session */}
      <section
        aria-label="Conversation"
        className={cn(
          'flex min-w-0 flex-1 flex-col lg:min-w-[360px]',
          showPanel && maximized && 'lg:hidden',
        )}
      >
        <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border px-4">
          <div className="flex min-w-0 items-center gap-2 text-sm">
            <h1 title={projectFolder} className="shrink-0 truncate font-display font-semibold">
              {folderName}
            </h1>
            <span className="text-muted-foreground" aria-hidden="true">
              /
            </span>
            <span className="truncate text-muted-foreground">{session.title || 'Local session'}</span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {localAgent && (
              <div
                role="status"
                aria-live="polite"
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium',
                  hostState === 'connected'
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    : hostState === 'connecting'
                      ? 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                      : 'border-border bg-muted text-muted-foreground',
                )}
              >
                <Laptop className="h-3 w-3" aria-hidden="true" />
                {hostState === 'connected'
                  ? 'This computer'
                  : hostState === 'connecting'
                    ? 'Starting…'
                    : hostState === 'error'
                      ? 'Host error'
                      : 'Disconnected'}
              </div>
            )}
            {localAgent && !dock.open && (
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

        {/* Banners for browser-only viewing or host errors */}
        {!localAgent && (
          <div className="flex items-center gap-2 border-b border-border bg-muted/60 px-4 py-2 text-xs text-muted-foreground">
            <Laptop className="h-4 w-4 shrink-0 text-primary" />
            <span>
              Viewing synced history of an <strong>On this computer</strong> session. Open this
              session in V Ai Desktop on the registered computer to browse files or continue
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

        <div className="relative min-h-0 flex-1">
          <div
            ref={scrollRef}
            onScroll={handleScroll}
            className="h-full overflow-y-auto px-4 py-5"
            aria-label="Chat transcript"
          >
            <div className={cn('w-full space-y-3', showPanel ? 'max-w-none' : 'transcript-col')}>
              {timeline.length === 0 ? (
                <div className="py-10 text-center text-xs text-muted-foreground">
                  Ready on this computer. Send a prompt below to work in{' '}
                  <span className="font-mono">{projectFolder || 'your folder'}</span>.
                </div>
              ) : (
                <ChatTimeline
                  items={timeline}
                  messageActions={actions}
                  onOpenFile={localAgent ? (p) => void openLocalFile(p) : undefined}
                  pendingApprovals={stream?.pendingApprovals}
                  submittingApproval={submittingApproval}
                  onDecideApproval={(id, decision, msg) => void handleDecideApproval(id, decision, msg)}
                />
              )}
              {signingIn ? (
                <div className="rounded-xl border border-primary/40 bg-card p-3 text-sm">
                  <p className="font-medium">Sign in with {signingInName}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Finish the sign-in in the browser. I continue when it is done.
                  </p>
                </div>
              ) : null}
              {pendingConnect ? (
                <div className="rounded-xl border border-primary/40 bg-card p-3 text-sm">
                  <p className="font-medium">Connect {pendingConnect.query}?</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Choose a connector. You sign in with that service, then I continue.
                  </p>
                  <div className="mt-3 space-y-2">
                    {pendingConnect.matches.map((match) => (
                      <div key={match.id} className="flex items-start justify-between gap-3 rounded-md border border-border p-2">
                        <div className="min-w-0">
                          <p className="font-medium">{match.name}</p>
                          <p className="text-xs text-muted-foreground">{match.oneLiner || match.url}</p>
                          <p className="truncate font-mono text-[11px] text-muted-foreground">{match.url}</p>
                        </div>
                        <Button type="button" size="sm" onClick={() => void approveConnect(match.id)}>
                          Connect
                        </Button>
                      </div>
                    ))}
                  </div>
                  <div className="mt-3 flex justify-end">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setPrompt(pendingConnect.content);
                        setPendingConnect(null);
                      }}
                    >
                      Deny
                    </Button>
                  </div>
                </div>
              ) : null}
            </div>
          </div>

          <ChaptersMenu chapters={chapters} onJump={jumpTo} />

          {!stickToBottom && (
            <Button
              size="xs"
              variant="secondary"
              className="absolute bottom-3 right-4 shadow-md"
              onClick={() => {
                setStickToBottom(true);
                const el = scrollRef.current;
                if (el) el.scrollTop = el.scrollHeight;
              }}
            >
              <ArrowDown className="h-3 w-3" />
              Jump to latest
            </Button>
          )}
        </div>

        {/* Composer */}
        <form onSubmit={(e) => void handleSend(e)} className="shrink-0 px-4 pb-4">
          <div className={cn('w-full', showPanel ? 'max-w-none' : 'transcript-col')}>
            {activeApproval && (
              <div className="mb-1.5 text-[11px] font-medium text-amber-600 dark:text-amber-400">
                Resolve the pending tool approval before sending another message.
              </div>
            )}
            <div
              {...attach.dropProps}
              className={cn(
                'rounded-3xl border bg-card p-2 shadow-[0_10px_30px_-22px_rgb(0_0_0/0.7)] transition-colors focus-within:border-ring',
                isRunning ? 'border-primary/50' : 'border-border',
              )}
            >
              <PendingAttachments items={attach.items} onRemove={attach.remove} />
              <Textarea
                ref={composerRef}
                onPaste={attach.onPaste}
                aria-label="Prompt message"
                rows={2}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={handleKeyDown}
                maxLength={MAX_PROMPT_LENGTH}
                placeholder={
                  !localAgent
                    ? 'Open in V Ai Desktop to send prompts to this local session…'
                    : isStopped
                      ? 'This session is stopped.'
                      : hostState !== 'connected'
                        ? 'Connecting to this computer…'
                        : 'Ask anything… (Enter to send, Shift+Enter for newline)'
                }
                disabled={!localAgent || hostState !== 'connected' || isStopped || Boolean(activeApproval)}
                className="min-h-[52px] max-h-48 resize-none border-0 bg-transparent px-2 text-sm shadow-none focus-visible:shadow-none focus-visible:outline-none"
              />
              <div className="flex flex-wrap items-center justify-between gap-2 pl-1">
                <div className="flex max-w-full items-center gap-2 text-[11px] text-muted-foreground">
                  {canAttach && (
                    <AttachButton
                      onFiles={attach.add}
                      disabled={hostState !== 'connected' || isStopped}
                    />
                  )}
                  <SelectNative
                    aria-label="Permission mode"
                    value={sanitizeMode(session.permission_mode)}
                    onChange={(e) => updateModeMutation.mutate(e.target.value as LocalPermissionMode)}
                    disabled={!localAgent || isStopped || updateModeMutation.isPending}
                    className="h-7 w-32 text-[11px]"
                  >
                    {PERMISSION_MODES.map((m) => (
                      <option key={m.value} value={m.value}>
                        {m.value}
                      </option>
                    ))}
                  </SelectNative>
                  {localAgent?.setModel ? (
                    <ModelSwitcher
                      key={session.id}
                      model={session.model}
                      hasMessages={timeline.length > 0}
                      disabled={isStopped || switchModel.isPending}
                      onSwitch={(next) => switchModel.mutate(next)}
                    />
                  ) : (
                    <span className="truncate">{modelLabel(session.model)}</span>
                  )}
                </div>
                <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5">
                  {(stream?.totalEstimatedCostUsd ?? 0) > 0 && (
                    <span className="hidden text-[11px] text-muted-foreground sm:inline">
                      {formatEstimatedUsd(stream?.totalEstimatedCostUsd)} est.
                    </span>
                  )}
                  {pendingApprovals.length > 0 && (
                    <Badge variant="warning" className="gap-1">
                      <ShieldAlert className="h-3 w-3" />
                      {pendingApprovals.length} pending
                    </Badge>
                  )}
                  <StatusBadge status={effectiveStatus} />
                  {localAgent && hostState !== 'connected' && !isStopped && (
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={() => void connectLocalHost()}
                    >
                      <RefreshCw className="h-3 w-3" />
                      Reconnect
                    </Button>
                  )}
                  {localAgent && isRunning && hostState === 'connected' && (
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={() => void handleInterrupt()}
                    >
                      <Pause className="h-3 w-3" />
                      Interrupt
                    </Button>
                  )}
                  <Button
                    type="submit"
                    size="icon"
                    className="h-8 w-8 shrink-0"
                    aria-label="Send message"
                    disabled={
                      (!prompt.trim() && attach.items.length === 0) ||
                      !localAgent ||
                      hostState !== 'connected' ||
                      isStopped ||
                      signingIn ||
                      switchModel.isPending ||
                      Boolean(activeApproval)
                    }
                  >
                    <Send className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            </div>
          </div>
        </form>
      </section>

      {/* Right panel: this folder's files and changes, plus the opened file, as tabs */}
      {localAgent && (
        <>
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
              availableTools={availableTools}
              changes={gitInfo}
              onOpenMenu={() => void refreshWorkspace()}
              editorTabs={viewerTabs}
              activeId={activeTabId}
              maximized={maximized}
              onSelect={setActiveTabId}
              onClose={closePanel}
              onAddTool={addTool}
              onToggleMaximized={() => setMaximized((m) => !m)}
              onHide={() => setDockOpen(false)}
            />

            <div className="min-h-0 flex-1 overflow-hidden">
              {(activeTabId === 'files' || activeTabId === 'changes') && (
                <div className="flex h-full flex-col">
                  <div className="flex shrink-0 items-center justify-between gap-2 px-3 py-1.5 text-[11px] text-muted-foreground">
                    <span title={projectFolder} className="truncate font-mono">
                      {activeTabId === 'changes' && gitInfo?.isRepo ? (
                        <>
                          <GitBranch className="mr-1.5 inline h-3.5 w-3.5" />
                          {gitInfo.branch}
                        </>
                      ) : (
                        projectFolder
                      )}
                    </span>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-6 w-6 shrink-0"
                      onClick={() => void refreshWorkspace()}
                      aria-label="Refresh files and git changes"
                    >
                      <RefreshCw className={cn('h-3.5 w-3.5', treeLoading && 'animate-spin')} />
                    </Button>
                  </div>

                  <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
                    {treeError && <p className="p-2 text-xs text-destructive">{treeError}</p>}

                    {activeTabId === 'files' && treeRoot && (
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

                    {activeTabId === 'changes' &&
                      (!gitInfo?.isRepo ? (
                        <p className="px-2 py-4 text-center text-xs text-muted-foreground">
                          This folder is not a Git repository.
                        </p>
                      ) : gitInfo.files.length === 0 ? (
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
                                  'flex min-h-8 w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs cursor-pointer',
                                  selectedPath === item.path
                                    ? 'bg-accent text-foreground font-medium'
                                    : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
                                )}
                              >
                                <span className="w-5 shrink-0 font-mono text-[10px] font-semibold text-amber-400">
                                  {item.status.trim() || 'M'}
                                </span>
                                <span className="min-w-0">
                                  <span className="block truncate text-foreground">
                                    {item.path.split('/').pop() || item.path}
                                  </span>
                                  {item.path.includes('/') && (
                                    <span className="block truncate font-mono text-[10px] text-muted-foreground">
                                      {item.path.slice(0, item.path.lastIndexOf('/'))}
                                    </span>
                                  )}
                                </span>
                              </button>
                            </li>
                          ))}
                        </ul>
                      ))}
                  </div>
                </div>
              )}

              {activeTabId === 'preview' || tools.includes('preview') ? (
                <div className={cn('h-full', activeTabId !== 'preview' && 'hidden')}>
                  <LinkPreviewPane url={previewUrl} active={showPanel && activeTabId === 'preview'} onNavigate={setPreviewUrl} />
                </div>
              ) : null}

              {terminal && projectFolder && tools.includes('terminal') && (
                <div className={cn('h-full', activeTabId !== 'terminal' && 'hidden')}>
                  <LocalTerminal
                    key={sessionId}
                    terminal={terminal}
                    sessionId={sessionId}
                    folder={projectFolder}
                    active={showPanel && activeTabId === 'terminal'}
                  />
                </div>
              )}

              {activeTabId === VIEWER_TAB && (
                <div className="flex h-full flex-col">
                  {inspectorLoading && <LoadingState label="Loading local file…" />}

                  {!inspectorLoading && inspector.kind === 'error' && (
                    <div className="p-6 text-xs text-destructive">
                      <div className="font-mono font-medium">{inspector.path}</div>
                      <p className="mt-1">{inspector.message}</p>
                    </div>
                  )}

                  {!inspectorLoading && inspector.kind === 'image' && (
                    <>
                      <div className="flex items-center justify-between border-b border-border bg-card/50 px-3 py-1.5 text-xs">
                        <span className="truncate font-mono text-foreground">{inspector.path}</span>
                        <span className="text-muted-foreground">{formatBytes(inspector.size)}</span>
                      </div>
                      <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-4">
                        <button
                          type="button"
                          aria-label={`View ${inspector.path}`}
                          onClick={() => setImagePreview({ src: inspector.dataUrl, alt: inspector.path })}
                          className="max-h-full min-h-0 max-w-full"
                        >
                          <img
                            src={inspector.dataUrl}
                            alt={inspector.path}
                            className="max-h-full min-h-0 max-w-full rounded-lg border border-border object-contain"
                          />
                        </button>
                      </div>
                    </>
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
                </div>
              )}

              {tools.length === 0 && viewerTabs.length === 0 && (
                <p className="p-6 text-center text-xs text-muted-foreground">
                  Use + to open changes, a browser, files or a terminal.
                </p>
              )}
            </div>
          </section>
        </>
      )}

    </div>
    {imagePreview && (
      <ImageLightbox
        src={imagePreview.src}
        alt={imagePreview.alt}
        open
        onOpenChange={(next) => !next && setImagePreview(null)}
      />
    )}
    </ChatPreviewProvider>
  );
}
