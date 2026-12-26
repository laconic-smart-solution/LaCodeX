import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown,
  Bot,
  FlaskConical,
  Pause,
  Play,
  Plus,
  Send,
  ShieldAlert,
  Square,
} from 'lucide-react';
import { type FormEvent, type KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { isApiError } from '@/api/client';
import { CREDIT_EXHAUSTED, isCreditError } from '@/features/usage/credit';
import { filesApi, sessionsApi } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
import type { SessionOut, SessionStatus } from '@/api/types';
import { useAuth } from '@/auth/AuthProvider';
import { EmptyState } from '@/components/shared/EmptyState';
import { ErrorState } from '@/components/shared/ErrorState';
import { LoadingState } from '@/components/shared/LoadingState';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { SelectNative } from '@/components/ui/select-native';
import { Textarea } from '@/components/ui/textarea';
import { notifyInBackground } from '@/platform/desktop';
import { FolderAccess } from '@/platform/FolderAccess';
import { cn, formatEstimatedUsd } from '@/lib/utils';
import { AgentSocket } from '@/realtime/agentSocket';
import { FakeAgentWebSocket, RECORDED_FIXTURES } from '@/realtime/fakeAgentSocket';
import type { FileChangedData } from '@/realtime/types';
import { buildTimeline, useSessionEventsStore } from '@/stores/sessionEvents';
import { useSettingsStore } from '@/stores/settings';
import { useUiStore } from '@/stores/ui';
import {
  AttachButton,
  PendingAttachments,
} from './attachments';
import { ChatPreviewProvider } from '@/features/preview/ChatPreviewContext';
import { ChaptersMenu } from './ChaptersMenu';
import { ChatTimeline } from './ChatTimeline';
import { ModelSwitcher } from './ModelPicker';
import { DEFAULT_MODEL, modelLabel, MODELS } from './models';
import { useSwitchModel } from './useSwitchModel';
import { loadEarlierEvents, useMessageActions } from './useMessageActions';
import { rememberPreview, safeFileName, useAttachments } from './useAttachments';

const MAX_PROMPT_LENGTH = 100_000;
const HISTORY_TAIL = 100;

function toEnvelope(row: {
  event_id: string;
  session_id: string;
  sequence: number | null;
  type: string;
  data: Record<string, unknown>;
  created_at: string;
  ephemeral?: boolean;
}) {
  return {
    event_id: row.event_id,
    session_id: row.session_id,
    sequence: row.sequence,
    type: row.type,
    data: row.data,
    created_at: row.created_at,
    ephemeral: row.ephemeral,
  };
}

const PERMISSION_MODES: Array<{
  value: 'default' | 'acceptEdits' | 'plan';
  label: string;
  help: string;
}> = [
  {
    value: 'default',
    label: 'Default (ask before terminal commands)',
    help: 'Prompts for approval before running shell commands. Other tools are auto-approved.',
  },
  {
    value: 'acceptEdits',
    label: 'Accept Edits (auto-approve project edits)',
    help: 'Auto-approves file edits inside the project; commands still require approval.',
  },
  {
    value: 'plan',
    label: 'Plan (read-only planning)',
    help: 'Read-only mode: edits are denied while exploring and planning.',
  },
];

export interface ChatPanelProps {
  projectId: string;
  selectedSessionId: string | null;
  onSelectSession: (sessionId: string) => void;
  onOpenFile?: (path: string) => void;
  onOpenLink?: (url: string) => void;
  onFileChanged?: (path: string) => void;
  /** When the side panel is open, the chat uses the full column so no empty band sits beside the preview. */
  fillWidth?: boolean;
}

export function ChatPanel({
  projectId,
  selectedSessionId,
  onSelectSession,
  onOpenFile,
  onOpenLink,
  onFileChanged,
  fillWidth = false,
}: ChatPanelProps) {
  const queryClient = useQueryClient();
  const { logout } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const isMockMode = searchParams.get('mock') === '1';

  const addToast = useUiStore((s) => s.addToast);
  const setSocketState = useUiStore((s) => s.setSocketState);
  const removeSocketState = useUiStore((s) => s.removeSocketState);

  const [mockFixtureId, setMockFixtureId] = useState(RECORDED_FIXTURES[0]!.id);
  const [mockRunNonce, setMockRunNonce] = useState(0);

  const [newDialogOpen, setNewDialogOpen] = useState(false);
  // The sidebar and terminal ask for a new session with ?new=1.
  const newRequested = searchParams.get('new') === '1';
  const closeNewDialog = () => {
    setNewDialogOpen(false);
    if (newRequested) {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.delete('new');
          return next;
        },
        { replace: true },
      );
    }
  };
  const [newTitle, setNewTitle] = useState('');
  const [newModel, setNewModel] = useState(DEFAULT_MODEL);
  const [newPermMode, setNewPermMode] = useState<'default' | 'acceptEdits' | 'plan'>('default');

  const [prompt, setPrompt] = useState('');
  const attach = useAttachments(true);
  const [sending, setSending] = useState(false);
  const [fatalSocketMsg, setFatalSocketMsg] = useState<string | null>(null);
  const [submittingApproval, setSubmittingApproval] = useState(false);
  const [isAtBottom, setIsAtBottom] = useState(true);
  const [historyReady, setHistoryReady] = useState(false);
  const [hasEarlier, setHasEarlier] = useState(false);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const liveUpdatesRef = useRef(false);

  const scrollRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const socketRef = useRef<AgentSocket | null>(null);
  const lastSentRef = useRef('');
  const onFileChangedRef = useRef(onFileChanged);

  useEffect(() => {
    onFileChangedRef.current = onFileChanged;
  }, [onFileChanged]);

  const sessionsQuery = useQuery({
    queryKey: queryKeys.sessions({ projectId }),
    queryFn: () => sessionsApi.list({ projectId, limit: 50, offset: 0 }),
    enabled: !isMockMode,
  });

  // Auto-select most recent session if none selected
  useEffect(() => {
    // Not while ?new=1 is pending: selecting would drop it and close the dialog.
    if (isMockMode || newRequested) return;
    if (!selectedSessionId && sessionsQuery.data?.items.length) {
      onSelectSession(sessionsQuery.data.items[0]!.id);
    }
  }, [isMockMode, newRequested, selectedSessionId, sessionsQuery.data, onSelectSession]);

  const activeSessionId = isMockMode ? `mock-${mockFixtureId}` : selectedSessionId;

  const activeSessionMetaQuery = useQuery({
    queryKey: queryKeys.session(activeSessionId ?? ''),
    queryFn: () => sessionsApi.get(activeSessionId!),
    enabled: !isMockMode && Boolean(activeSessionId),
  });

  const activeSessionMeta: SessionOut | undefined =
    activeSessionMetaQuery.data ??
    sessionsQuery.data?.items.find((s) => s.id === activeSessionId);

  const allSessionsState = useSessionEventsStore((s) => s.sessions);
  const stream = activeSessionId ? allSessionsState[activeSessionId] : undefined;

  // Hydrate pending approvals on load
  useEffect(() => {
    if (isMockMode || !activeSessionId) return;
    let cancelled = false;
    sessionsApi
      .approvals(activeSessionId, 'PENDING')
      .then((list) => {
        if (!cancelled) {
          useSessionEventsStore.getState().hydratePendingApprovals(activeSessionId, list);
        }
      })
      .catch(() => {
        // ignore; socket replay handles live approvals too
      });
    return () => {
      cancelled = true;
    };
  }, [isMockMode, activeSessionId]);

  // Load only the latest events. Replaying the whole transcript used to refetch
  // session and file APIs once per historical status or file change.
  useEffect(() => {
    if (!activeSessionId) {
      setHistoryReady(false);
      return;
    }
    const store = useSessionEventsStore.getState();
    store.ensureSession(activeSessionId);
    setHistoryReady(false);
    setHasEarlier(false);
    liveUpdatesRef.current = false;
    if (isMockMode) {
      setHistoryReady(true);
      return;
    }
    let cancelled = false;
    void sessionsApi
      .get(activeSessionId)
      .then((session) => {
        const after = Math.max(0, (session.last_sequence ?? 0) - HISTORY_TAIL);
        return sessionsApi.events(activeSessionId, after, HISTORY_TAIL).then((rows) => ({ after, rows }));
      })
      .then(({ after, rows }) => {
        if (cancelled) return;
        for (const row of rows) {
          store.ingestEvent(toEnvelope(row));
        }
        setHasEarlier(after > 0 || (rows[0]?.sequence ?? 1) > 1);
        setHistoryReady(true);
      })
      .catch(() => {
        if (!cancelled) setHistoryReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, [activeSessionId, isMockMode]);

  // Connect live or mock AgentSocket
  useEffect(() => {
    if (!activeSessionId || !historyReady) return;

    const store = useSessionEventsStore.getState();
    if (isMockMode) {
      store.resetSession(activeSessionId);
    }
    store.ensureSession(activeSessionId);

    const socketKey = `agent:${activeSessionId}`;
    const fixture = RECORDED_FIXTURES.find((f) => f.id === mockFixtureId) ?? RECORDED_FIXTURES[0]!;

    const socket = new AgentSocket({
      sessionId: activeSessionId,
      tail: HISTORY_TAIL,
      wsFactory: isMockMode
        ? () =>
            new FakeAgentWebSocket({
              sessionId: activeSessionId,
              events: fixture.events,
              stepDelayMs: 220,
            })
        : undefined,
      callbacks: {
        getLastSequence: () =>
          useSessionEventsStore.getState().sessions[activeSessionId]?.lastSequence ?? 0,
        onStateChange: (st) => {
          setSocketState(socketKey, st);
          if (st === 'connected') setFatalSocketMsg(null);
        },
        onConnected: (info) => {
          useSessionEventsStore
            .getState()
            .onSocketConnected(activeSessionId, info.status as SessionStatus);
        },
        onReplayComplete: (lastSeq) => {
          useSessionEventsStore.getState().onReplayComplete(activeSessionId, lastSeq);
          liveUpdatesRef.current = true;
          if (!isMockMode) {
            void queryClient.invalidateQueries({ queryKey: queryKeys.session(activeSessionId) });
            void queryClient.invalidateQueries({ queryKey: ['sessions'] });
          }
        },
        onEvent: (event) => {
          const accepted = useSessionEventsStore.getState().ingestEvent(event);
          if (!liveUpdatesRef.current) return;
          if (accepted && event.type === 'file_changed') {
            const d = event.data as unknown as FileChangedData;
            if (d.path) onFileChangedRef.current?.(d.path);
          }
          if (accepted && (event.type === 'session_status' || event.type === 'session_completed')) {
            if (!isMockMode) {
              void queryClient.invalidateQueries({ queryKey: queryKeys.session(activeSessionId) });
              void queryClient.invalidateQueries({ queryKey: ['sessions'] });
            }
          }
        },
        onWsError: (err) => {
          if (err.code === CREDIT_EXHAUSTED) {
            setPrompt((current) => current || lastSentRef.current);
            useUiStore.getState().setTopUpOpen(true);
            return;
          }
          addToast({
            title: err.code.replace(/_/g, ' '),
            description: err.message,
            variant: 'error',
          });
        },
        onUnauthorized: () => {
          void logout();
        },
        onFatalClose: (code, reason) => {
          setFatalSocketMsg(`Session stream closed (${code}): ${reason}`);
        },
      },
    });

    socketRef.current = socket;
    socket.connect();

    return () => {
      socket.close();
      socketRef.current = null;
      removeSocketState(socketKey);
    };
  }, [
    activeSessionId,
    historyReady,
    isMockMode,
    mockFixtureId,
    mockRunNonce,
    projectId,
    queryClient,
    addToast,
    logout,
    setSocketState,
    removeSocketState,
  ]);

  const timeline = useMemo(
    () => buildTimeline(stream?.events ?? [], stream?.streamingBuffers ?? {}, stream?.thinkingBuffers ?? {}),
    [stream?.events, stream?.streamingBuffers, stream?.thinkingBuffers],
  );

  const pendingApprovalsList = useMemo(
    () => Object.values(stream?.pendingApprovals ?? {}),
    [stream?.pendingApprovals],
  );
  const currentApproval = pendingApprovalsList[0] ?? null;

  const hasApproval = Boolean(currentApproval);
  useEffect(() => {
    if (hasApproval) {
      notifyInBackground('Claude is waiting for approval', 'Open the app to allow or deny it.');
    }
  }, [hasApproval]);

  const effectiveStatus = stream?.status ?? activeSessionMeta?.status ?? 'CREATED';
  const effectivePermMode = (activeSessionMeta?.permission_mode ??
    stream?.initInfo?.permission_mode ??
    'default') as 'default' | 'acceptEdits' | 'plan';

  const initModel = stream?.initInfo?.model;
  const metaModel = activeSessionMeta?.model;
  const availableModels = useMemo(() => {
    const set = new Set(MODELS);
    if (initModel) set.add(initModel);
    if (metaModel) set.add(metaModel);
    return Array.from(set);
  }, [initModel, metaModel]);

  // Auto-scroll when pinned to bottom
  useEffect(() => {
    if (!isAtBottom || !scrollRef.current) return;
    scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [timeline.length, stream?.streamingBuffers, isAtBottom]);

  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setIsAtBottom(distanceFromBottom < 48);
  }, []);

  const jumpToLatest = () => {
    if (!scrollRef.current) return;
    scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    setIsAtBottom(true);
  };

  // Mutations
  const createSessionMutation = useMutation({
    mutationFn: () =>
      sessionsApi.create({
        location: 'server',
        project_id: projectId,
        title: newTitle.trim() || null,
        model: newModel,
        permission_mode: newPermMode,
      }),
    onSuccess: (created) => {
      void queryClient.invalidateQueries({ queryKey: ['sessions'] });
      setNewDialogOpen(false);
      // Selects the new session and drops ?new=1 in one navigation.
      onSelectSession(created.id);
      setNewTitle('');
      addToast({ title: 'Session created', description: created.title, variant: 'success' });
    },
    onError: (err) => {
      addToast({
        title: 'Could not create session',
        description: isApiError(err) ? err.message : 'Unexpected error',
        requestId: isApiError(err) ? err.requestId : null,
        variant: 'error',
      });
    },
  });

  const updatePermMutation = useMutation({
    mutationFn: (mode: 'default' | 'acceptEdits' | 'plan') =>
      sessionsApi.update(activeSessionId!, { permission_mode: mode }),
    onSuccess: () => {
      if (activeSessionId) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.session(activeSessionId) });
        void queryClient.invalidateQueries({ queryKey: ['sessions'] });
      }
      addToast({ title: 'Permission mode updated', variant: 'success' });
    },
    onError: (err) => {
      addToast({
        title: 'Failed to change permission mode',
        description: isApiError(err) ? err.message : 'Unexpected error',
        variant: 'error',
      });
    },
  });

  const switchModel = useSwitchModel(activeSessionId);

  const interruptMutation = useMutation({
    mutationFn: async () => {
      if (socketRef.current?.send({ type: 'interrupt' })) return;
      if (!isMockMode && activeSessionId) await sessionsApi.interrupt(activeSessionId);
    },
    onSuccess: () => addToast({ title: 'Interrupt signal sent', variant: 'default' }),
  });

  const stopMutation = useMutation({
    mutationFn: async () => {
      if (socketRef.current?.send({ type: 'stop' })) return;
      if (!isMockMode && activeSessionId) await sessionsApi.stop(activeSessionId);
    },
    onSuccess: () => {
      if (!isMockMode && activeSessionId) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.session(activeSessionId) });
        void queryClient.invalidateQueries({ queryKey: ['sessions'] });
      }
      addToast({ title: 'Session stopped', variant: 'default' });
    },
  });

  const resumeMutation = useMutation({
    mutationFn: () => sessionsApi.resume(activeSessionId!),
    onSuccess: () => {
      if (activeSessionId) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.session(activeSessionId) });
        void queryClient.invalidateQueries({ queryKey: ['sessions'] });
      }
      addToast({ title: 'Session resumed', variant: 'success' });
    },
    onError: (err) => {
      addToast({
        title: 'Could not resume session',
        description: isApiError(err) ? err.message : 'Unexpected error',
        variant: 'error',
      });
    },
  });

  const handleSendPrompt = async () => {
    const content = prompt.trim();
    const pending = attach.items;
    if ((!content && pending.length === 0) || !activeSessionId || sending || switchModel.isPending) return;
    if (content.length > MAX_PROMPT_LENGTH) {
      addToast({
        title: 'Prompt too long',
        description: `Maximum prompt length is ${MAX_PROMPT_LENGTH.toLocaleString()} characters.`,
        variant: 'warning',
      });
      return;
    }

    if (pending.length > 0 && !isMockMode) {
      setSending(true);
      try {
        const paths: string[] = [];
        for (const item of pending) {
          const name = safeFileName(item.file.name);
          const stored = await filesApi.upload({
            projectId,
            directory: `.laconic/attachments/${crypto.randomUUID()}`,
            file: new File([item.file], name, { type: item.file.type }),
          });
          rememberPreview(stored.path, item.preview);
          paths.push(stored.path);
        }
        await sessionsApi.sendMessage(activeSessionId, { content, attachments: paths });
        setPrompt('');
        attach.clear();
        if (useSettingsStore.getState().scrollToBottomOnSend) jumpToLatest();
      } catch (err) {
        if (isCreditError(err)) return;
        addToast({
          title: 'Failed to send files',
          description: isApiError(err) ? err.message : 'Unexpected error',
          requestId: isApiError(err) ? err.requestId : null,
          variant: 'error',
        });
      } finally {
        setSending(false);
      }
      return;
    }
    if (!content) return;

    setPrompt('');
    lastSentRef.current = content;
    const sentViaWs = socketRef.current?.send({ type: 'user_message', content }) ?? false;
    if (!sentViaWs && !isMockMode) {
      try {
        await sessionsApi.sendMessage(activeSessionId, { content });
      } catch (err) {
        setPrompt(content);
        if (isCreditError(err)) return;
        addToast({
          title: 'Failed to send message',
          description: isApiError(err) ? err.message : 'Unexpected error',
          requestId: isApiError(err) ? err.requestId : null,
          variant: 'error',
        });
      }
    }
    if (useSettingsStore.getState().scrollToBottomOnSend) jumpToLatest();
  };

  const handleComposerKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSendPrompt();
    }
  };

  const handleApprovalDecide = async (
    approvalId: string,
    decision: 'approve' | 'deny',
    message?: string,
  ) => {
    if (!activeSessionId) return;
    setSubmittingApproval(true);
    try {
      const sentViaWs =
        socketRef.current?.send({
          type: 'approval_decision',
          approval_id: approvalId,
          decision,
          message,
        }) ?? false;
      if (!sentViaWs && !isMockMode) {
        await sessionsApi.decideApproval(activeSessionId, approvalId, { decision, message });
        useSessionEventsStore.getState().resolveApprovalLocally(activeSessionId, approvalId);
      }
    } catch (err) {
      addToast({
        title: 'Approval decision failed',
        description: isApiError(err) ? err.message : 'Unexpected error',
        variant: 'error',
      });
    } finally {
      setSubmittingApproval(false);
    }
  };

  const handleCreateSessionSubmit = (e: FormEvent) => {
    e.preventDefault();
    createSessionMutation.mutate();
  };

  const isWaitingApproval = effectiveStatus === 'WAITING_FOR_APPROVAL' || Boolean(currentApproval);
  const isRunning = effectiveStatus === 'RUNNING' || effectiveStatus === 'INITIALIZING';
  const canResume =
    !isMockMode &&
    (effectiveStatus === 'STOPPED' || effectiveStatus === 'FAILED') &&
    Boolean(activeSessionMeta?.resumable);

  const stopFollowing = useCallback(() => setIsAtBottom(false), []);
  const earlierLoaded = useCallback(
    (more: boolean) => {
      setHasEarlier(more);
      if (!activeSessionId) return;
      // Older rows can contain approvals that were settled later: ask which are still open.
      void sessionsApi
        .approvals(activeSessionId, 'PENDING')
        .then((list) => useSessionEventsStore.getState().hydratePendingApprovals(activeSessionId, list))
        .catch(() => {});
    },
    [activeSessionId],
  );
  const { actions, chapters, jumpTo } = useMessageActions({
    sessionId: activeSessionId,
    title: activeSessionMeta?.title,
    scrollRef,
    composerRef,
    stopFollowing,
    enabled: !isMockMode,
    onEarlierLoaded: earlierLoaded,
    onAttach:
      isMockMode || sending || isWaitingApproval || effectiveStatus === 'STOPPED' ? undefined : attach.add,
    onFork:
      isMockMode || !activeSessionId
        ? undefined
        : async (eventId, title) => {
            const forked = await sessionsApi.fork(activeSessionId, { event_id: eventId, title });
            void queryClient.invalidateQueries({ queryKey: ['sessions'] });
            onSelectSession(forked.id);
          },
  });

  return (
    <ChatPreviewProvider onOpenFile={onOpenFile} onOpenLink={onOpenLink}>
    <div className="flex h-full min-h-0 flex-col">
      {/* Mock mode banner */}
      {isMockMode && (
        <div className="space-y-1.5 border-b border-purple-500/40 bg-purple-500/10 p-2 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 font-semibold text-purple-700 dark:text-purple-300">
              <FlaskConical className="h-3.5 w-3.5" />
              Mock Replay Mode (?mock=1)
            </span>
            <Button
              size="xs"
              variant="outline"
              onClick={() => setMockRunNonce((n) => n + 1)}
            >
              Replay
            </Button>
          </div>
          <SelectNative
            aria-label="Select recorded session fixture"
            value={mockFixtureId}
            onChange={(e) => setMockFixtureId(e.target.value)}
            className="h-7 text-xs"
          >
            {RECORDED_FIXTURES.map((f) => (
              <option key={f.id} value={f.id}>
                {f.label}
              </option>
            ))}
          </SelectNative>
        </div>
      )}

      {/* Transcript area */}
      <div className="relative min-h-0 flex-1">
        {!isMockMode && sessionsQuery.isPending ? (
          <LoadingState label="Loading sessions…" />
        ) : !isMockMode && sessionsQuery.error ? (
          <div className="p-3">
            <ErrorState error={sessionsQuery.error} onRetry={() => void sessionsQuery.refetch()} />
          </div>
        ) : !activeSessionId ? (
          <div className="p-4">
            <EmptyState
              icon={<Bot className="h-7 w-7" />}
              title="Start a Claude Code session"
              description="Create a session to ask questions, edit files, and run commands with policy-guarded approvals."
              action={
                <Button size="sm" onClick={() => setNewDialogOpen(true)}>
                  <Plus className="h-3.5 w-3.5" />
                  New session
                </Button>
              }
            />
          </div>
        ) : (
          <>
            <div
              ref={scrollRef}
              onScroll={handleScroll}
              className="h-full overflow-y-auto px-4 py-6"
              aria-label="Chat transcript"
            >
              <div className={cn('w-full space-y-4', fillWidth ? 'max-w-none' : 'transcript-col')}>
              {fatalSocketMsg && (
                <div
                  role="alert"
                  className="rounded-md border border-destructive/50 bg-destructive/10 p-2.5 text-xs text-destructive"
                >
                  {fatalSocketMsg}
                </div>
              )}

              {hasEarlier && (
                <div className="flex justify-center">
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={loadingEarlier}
                    onClick={() => {
                      if (!activeSessionId || loadingEarlier) return;
                      setLoadingEarlier(true);
                      void loadEarlierEvents(activeSessionId)
                        .then(earlierLoaded)
                        .finally(() => setLoadingEarlier(false));
                    }}
                  >
                    {loadingEarlier ? 'Loading earlier messages…' : 'Load earlier messages'}
                  </Button>
                </div>
              )}

              {timeline.length === 0 ? (
                <div className="py-10 text-center text-xs text-muted-foreground">
                  Session connected. Send a prompt below to start a turn.
                </div>
              ) : (
                <ChatTimeline
                  items={timeline}
                  onOpenFile={onOpenFile}
                  projectId={projectId}
                  messageActions={actions}
                  pendingApprovals={stream?.pendingApprovals}
                  submittingApproval={submittingApproval}
                  onDecideApproval={(id, decision, msg) => void handleApprovalDecide(id, decision, msg)}
                />
              )}
              </div>
            </div>

            <ChaptersMenu chapters={chapters} onJump={jumpTo} />

            {!isAtBottom && (
              <Button
                size="xs"
                variant="secondary"
                onClick={jumpToLatest}
                className="absolute bottom-3 right-4 shadow-md"
              >
                <ArrowDown className="h-3 w-3" />
                Jump to latest
              </Button>
            )}
          </>
        )}
      </div>

      {/* Composer */}
      {activeSessionId && (
        <div className="shrink-0 px-4 pb-4">
          <div className={cn('w-full', fillWidth ? 'max-w-none' : 'transcript-col')}>
            {isWaitingApproval && (
              <div className="mb-1.5 text-[11px] font-medium text-amber-600 dark:text-amber-400">
                Resolve the pending tool approval before sending another message.
              </div>
            )}
            {isRunning && !isWaitingApproval && (
              <div className="mb-1.5 text-[11px] text-sky-600 dark:text-sky-400">
                Turn in progress — additional prompts will be queued in order.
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
                onKeyDown={handleComposerKeyDown}
                disabled={isWaitingApproval || effectiveStatus === 'STOPPED'}
                placeholder={
                  effectiveStatus === 'STOPPED'
                    ? 'Session is stopped — click Resume to continue'
                    : 'Ask anything… (Enter to send, Shift+Enter for newline)'
                }
                className="min-h-[52px] max-h-48 resize-none border-0 bg-transparent px-2 text-sm shadow-none focus-visible:shadow-none focus-visible:outline-none"
              />
              <div className="flex flex-wrap items-center justify-between gap-2 pl-1">
                <div className="flex max-w-full items-center gap-2 text-[11px] text-muted-foreground">
                  <AttachButton
                    onFiles={attach.add}
                    disabled={effectiveStatus === 'STOPPED' || sending}
                  />
                  <FolderAccess />
                  {!isMockMode && (
                    <SelectNative
                      aria-label="Permission mode"
                      value={effectivePermMode}
                      onChange={(e) =>
                        updatePermMutation.mutate(
                          e.target.value as 'default' | 'acceptEdits' | 'plan',
                        )
                      }
                      disabled={updatePermMutation.isPending}
                      className="h-7 w-32 text-[11px]"
                      title={PERMISSION_MODES.find((m) => m.value === effectivePermMode)?.help}
                    >
                      {PERMISSION_MODES.map((m) => (
                        <option key={m.value} value={m.value}>
                          {m.value}
                        </option>
                      ))}
                    </SelectNative>
                  )}
                  {metaModel && !isMockMode ? (
                    <ModelSwitcher
                      key={activeSessionId}
                      model={metaModel}
                      hasMessages={timeline.length > 0}
                      disabled={switchModel.isPending || effectiveStatus === 'STOPPED'}
                      onSwitch={(next) => switchModel.mutate(next)}
                    />
                  ) : (
                    <span className="truncate">{metaModel ?? initModel}</span>
                  )}
                  {prompt.length > MAX_PROMPT_LENGTH * 0.9 && (
                    <span>
                      {prompt.length.toLocaleString()} / {MAX_PROMPT_LENGTH.toLocaleString()}
                    </span>
                  )}
                </div>
                <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5">
                  {Number(activeSessionMeta?.estimated_cost_usd ?? stream?.totalEstimatedCostUsd ?? 0) > 0 && (
                    <span className="hidden text-[11px] text-muted-foreground sm:inline">
                      {formatEstimatedUsd(activeSessionMeta?.estimated_cost_usd ?? stream?.totalEstimatedCostUsd)} est.
                    </span>
                  )}
                  {pendingApprovalsList.length > 0 && (
                    <Badge variant="warning" className="gap-1">
                      <ShieldAlert className="h-3 w-3" />
                      {pendingApprovalsList.length} pending
                    </Badge>
                  )}
                  <StatusBadge status={effectiveStatus} />
                  {isRunning && (
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => interruptMutation.mutate()}
                      title="Interrupt current turn"
                    >
                      <Pause className="h-3 w-3" />
                      Interrupt
                    </Button>
                  )}
                  {canResume ? (
                    <Button
                      size="xs"
                      variant="default"
                      disabled={resumeMutation.isPending}
                      onClick={() => resumeMutation.mutate()}
                    >
                      <Play className="h-3 w-3" />
                      Resume
                    </Button>
                  ) : (
                    effectiveStatus !== 'STOPPED' && (
                      <Button
                        size="xs"
                        variant="ghost"
                        onClick={() => stopMutation.mutate()}
                        title="Stop session runtime"
                      >
                        <Square className="h-3 w-3" />
                        Stop
                      </Button>
                    )
                  )}
                  <Button
                    size="icon"
                    className="h-8 w-8 shrink-0"
                    aria-label="Send message"
                    disabled={
                      (!prompt.trim() && attach.items.length === 0) ||
                      sending ||
                      switchModel.isPending ||
                      isWaitingApproval ||
                      effectiveStatus === 'STOPPED'
                    }
                    onClick={() => void handleSendPrompt()}
                  >
                    <Send className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* New Session Dialog */}
      <Dialog
        open={newDialogOpen || newRequested}
        onOpenChange={(open) => (open ? setNewDialogOpen(true) : closeNewDialog())}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New session</DialogTitle>
            <DialogDescription>
              Start a session in this project. Ask for any task, not only code.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateSessionSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="session-title" className="text-sm font-medium">
                Title <span className="text-xs text-muted-foreground">(optional)</span>
              </label>
              <Input
                id="session-title"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="e.g. Implement billing webhook"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="session-model" className="text-sm font-medium">
                Model
              </label>
              <SelectNative
                id="session-model"
                value={newModel}
                onChange={(e) => setNewModel(e.target.value)}
              >
                {availableModels.map((m) => (
                  <option key={m} value={m}>
                    {modelLabel(m)}
                  </option>
                ))}
              </SelectNative>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="session-perm-mode" className="text-sm font-medium">
                Permission mode
              </label>
              <SelectNative
                id="session-perm-mode"
                value={newPermMode}
                onChange={(e) =>
                  setNewPermMode(e.target.value as 'default' | 'acceptEdits' | 'plan')
                }
              >
                {PERMISSION_MODES.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </SelectNative>
              <p className="text-xs text-muted-foreground">
                {PERMISSION_MODES.find((m) => m.value === newPermMode)?.help}
              </p>
            </div>

            <DialogFooter>
              <Button variant="outline" onClick={closeNewDialog}>
                Cancel
              </Button>
              <Button type="submit" disabled={createSessionMutation.isPending}>
                {createSessionMutation.isPending ? 'Creating…' : 'Create session'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
    </ChatPreviewProvider>
  );
}
