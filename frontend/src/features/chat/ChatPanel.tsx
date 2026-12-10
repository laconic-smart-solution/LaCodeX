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
import { sessionsApi } from '@/api/endpoints';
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
import { ApprovalDialog } from '@/features/approvals/ApprovalDialog';
import { cn, formatEstimatedUsd } from '@/lib/utils';
import { AgentSocket } from '@/realtime/agentSocket';
import { FakeAgentWebSocket, RECORDED_FIXTURES } from '@/realtime/fakeAgentSocket';
import type { FileChangedData } from '@/realtime/types';
import { buildTimeline, useSessionEventsStore } from '@/stores/sessionEvents';
import { useUiStore } from '@/stores/ui';
import { ChatEventItem } from './ChatEventItem';

const DEFAULT_MODELS = ['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-5-5'];
const MAX_PROMPT_LENGTH = 100_000;

const PERMISSION_MODES: Array<{
  value: 'default' | 'acceptEdits' | 'plan';
  label: string;
  help: string;
}> = [
  {
    value: 'default',
    label: 'Default (ask before edits & commands)',
    help: 'Prompts for approval on file edits and non-safe commands.',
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
  onFileChanged?: (path: string) => void;
}

export function ChatPanel({
  projectId,
  selectedSessionId,
  onSelectSession,
  onOpenFile,
  onFileChanged,
}: ChatPanelProps) {
  const queryClient = useQueryClient();
  const { logout } = useAuth();
  const [searchParams] = useSearchParams();
  const isMockMode = searchParams.get('mock') === '1';

  const addToast = useUiStore((s) => s.addToast);
  const setSocketState = useUiStore((s) => s.setSocketState);
  const removeSocketState = useUiStore((s) => s.removeSocketState);

  const [mockFixtureId, setMockFixtureId] = useState(RECORDED_FIXTURES[0]!.id);
  const [mockRunNonce, setMockRunNonce] = useState(0);

  const [newDialogOpen, setNewDialogOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newModel, setNewModel] = useState(DEFAULT_MODELS[0]!);
  const [newPermMode, setNewPermMode] = useState<'default' | 'acceptEdits' | 'plan'>('default');

  const [prompt, setPrompt] = useState('');
  const [fatalSocketMsg, setFatalSocketMsg] = useState<string | null>(null);
  const [submittingApproval, setSubmittingApproval] = useState(false);
  const [isAtBottom, setIsAtBottom] = useState(true);

  const scrollRef = useRef<HTMLDivElement>(null);
  const socketRef = useRef<AgentSocket | null>(null);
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
    if (isMockMode) return;
    if (!selectedSessionId && sessionsQuery.data?.items.length) {
      onSelectSession(sessionsQuery.data.items[0]!.id);
    }
  }, [isMockMode, selectedSessionId, sessionsQuery.data, onSelectSession]);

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

  // Connect live or mock AgentSocket
  useEffect(() => {
    if (!activeSessionId) return;

    const store = useSessionEventsStore.getState();
    if (isMockMode) {
      store.resetSession(activeSessionId);
    }
    store.ensureSession(activeSessionId);

    const socketKey = `agent:${activeSessionId}`;
    const fixture = RECORDED_FIXTURES.find((f) => f.id === mockFixtureId) ?? RECORDED_FIXTURES[0]!;

    const socket = new AgentSocket({
      sessionId: activeSessionId,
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
        },
        onEvent: (event) => {
          const accepted = useSessionEventsStore.getState().ingestEvent(event);
          if (accepted && event.type === 'file_changed') {
            const d = event.data as unknown as FileChangedData;
            if (d.path) onFileChangedRef.current?.(d.path);
          }
          if (accepted && (event.type === 'session_status' || event.type === 'session_completed')) {
            if (!isMockMode) {
              void queryClient.invalidateQueries({ queryKey: queryKeys.session(activeSessionId) });
              void queryClient.invalidateQueries({ queryKey: queryKeys.sessions({ projectId }) });
            }
          }
        },
        onWsError: (err) => {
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
    () => buildTimeline(stream?.events ?? [], stream?.streamingBuffers ?? {}),
    [stream?.events, stream?.streamingBuffers],
  );

  const pendingApprovalsList = useMemo(
    () => Object.values(stream?.pendingApprovals ?? {}),
    [stream?.pendingApprovals],
  );
  const currentApproval = pendingApprovalsList[0] ?? null;

  const effectiveStatus = stream?.status ?? activeSessionMeta?.status ?? 'CREATED';
  const effectivePermMode = (activeSessionMeta?.permission_mode ??
    stream?.initInfo?.permission_mode ??
    'default') as 'default' | 'acceptEdits' | 'plan';

  const initModel = stream?.initInfo?.model;
  const metaModel = activeSessionMeta?.model;
  const availableModels = useMemo(() => {
    const set = new Set(DEFAULT_MODELS);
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
        project_id: projectId,
        title: newTitle.trim() || null,
        model: newModel,
        permission_mode: newPermMode,
      }),
    onSuccess: (created) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.sessions({ projectId }) });
      onSelectSession(created.id);
      setNewDialogOpen(false);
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
        void queryClient.invalidateQueries({ queryKey: queryKeys.sessions({ projectId }) });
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
        void queryClient.invalidateQueries({ queryKey: queryKeys.sessions({ projectId }) });
      }
      addToast({ title: 'Session stopped', variant: 'default' });
    },
  });

  const resumeMutation = useMutation({
    mutationFn: () => sessionsApi.resume(activeSessionId!),
    onSuccess: () => {
      if (activeSessionId) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.session(activeSessionId) });
        void queryClient.invalidateQueries({ queryKey: queryKeys.sessions({ projectId }) });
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
    if (!content || !activeSessionId) return;
    if (content.length > MAX_PROMPT_LENGTH) {
      addToast({
        title: 'Prompt too long',
        description: `Maximum prompt length is ${MAX_PROMPT_LENGTH.toLocaleString()} characters.`,
        variant: 'warning',
      });
      return;
    }

    setPrompt('');
    const sentViaWs = socketRef.current?.send({ type: 'user_message', content }) ?? false;
    if (!sentViaWs && !isMockMode) {
      try {
        await sessionsApi.sendMessage(activeSessionId, { content });
      } catch (err) {
        setPrompt(content);
        addToast({
          title: 'Failed to send message',
          description: isApiError(err) ? err.message : 'Unexpected error',
          requestId: isApiError(err) ? err.requestId : null,
          variant: 'error',
        });
      }
    }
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

  return (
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

      {/* Session bar */}
      {!isMockMode && (
        <div className="flex shrink-0 items-center gap-1.5 border-b border-border p-2">
          <SelectNative
            aria-label="Select coding session"
            value={activeSessionId ?? ''}
            onChange={(e) => onSelectSession(e.target.value)}
            className="h-8 flex-1 text-xs"
            disabled={!sessionsQuery.data?.items.length}
          >
            {!sessionsQuery.data?.items.length ? (
              <option value="">No sessions yet</option>
            ) : (
              sessionsQuery.data.items.map((s) => {
                const pendingCount = Object.keys(
                  allSessionsState[s.id]?.pendingApprovals ?? {},
                ).length;
                const badge =
                  pendingCount > 0 || s.status === 'WAITING_FOR_APPROVAL' ? ' [APPROVAL]' : '';
                return (
                  <option key={s.id} value={s.id}>
                    {s.title || 'Untitled'} ({s.status}){badge}
                  </option>
                );
              })
            )}
          </SelectNative>
          <Button
            size="sm"
            variant="outline"
            className="h-8 shrink-0 px-2.5"
            onClick={() => setNewDialogOpen(true)}
            aria-label="New session"
          >
            <Plus className="h-3.5 w-3.5" />
            New
          </Button>
        </div>
      )}

      {/* Active session controls bar */}
      {activeSessionId && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-muted px-2.5 py-1.5 text-xs">
          <div className="flex items-center gap-1.5">
            <StatusBadge status={effectiveStatus} />
            {pendingApprovalsList.length > 0 && (
              <Badge variant="warning" className="gap-1">
                <ShieldAlert className="h-3 w-3" />
                {pendingApprovalsList.length} pending
              </Badge>
            )}
            {(stream?.totalEstimatedCostUsd ?? 0) > 0 && (
              <span className="text-[11px] text-muted-foreground">
                {formatEstimatedUsd(stream?.totalEstimatedCostUsd)} est.
              </span>
            )}
          </div>

          <div className="flex items-center gap-1">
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
          </div>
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
              className="h-full space-y-3 overflow-y-auto p-3"
              aria-label="Chat transcript"
            >
              {fatalSocketMsg && (
                <div
                  role="alert"
                  className="rounded-md border border-destructive/50 bg-destructive/10 p-2.5 text-xs text-destructive"
                >
                  {fatalSocketMsg}
                </div>
              )}

              {timeline.length === 0 ? (
                <div className="py-10 text-center text-xs text-muted-foreground">
                  Session connected. Send a prompt below to start a turn.
                </div>
              ) : (
                timeline.map((item) => (
                  <ChatEventItem key={item.key} item={item} onOpenFile={onOpenFile} />
                ))
              )}
            </div>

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
        <div className={cn('relative shrink-0 border-t border-border bg-[color-mix(in_srgb,var(--background)_50%,transparent)] p-2.5 backdrop-blur-xl transition-shadow duration-500', isRunning && 'shadow-[0_-12px_40px_-20px_var(--aurora-2)]')}>
          {isRunning && (
            <div aria-hidden="true" className="absolute inset-x-0 -top-px h-px bg-[linear-gradient(90deg,transparent,var(--aurora-1),var(--aurora-2),var(--aurora-3),transparent)] bg-[length:200%_100%] animate-shimmer" />
          )}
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
          <div className="flex items-end gap-2">
            <Textarea
              aria-label="Prompt message"
              rows={2}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={handleComposerKeyDown}
              disabled={isWaitingApproval || effectiveStatus === 'STOPPED'}
              placeholder={
                effectiveStatus === 'STOPPED'
                  ? 'Session is stopped — click Resume to continue'
                  : 'Ask Claude Code… (Enter to send, Shift+Enter for newline)'
              }
              className="min-h-[56px] max-h-40 resize-y text-xs"
            />
            <Button
              size="icon"
              className="h-9 w-9 shrink-0"
              aria-label="Send message"
              disabled={
                !prompt.trim() ||
                isWaitingApproval ||
                effectiveStatus === 'STOPPED'
              }
              onClick={() => void handleSendPrompt()}
            >
              <Send className="h-4 w-4" />
            </Button>
          </div>
          <div className="mt-1 flex items-center justify-between text-[10px] text-muted-foreground">
            <span>
              Mode: <code className="font-mono">{effectivePermMode}</code>
            </span>
            <span>
              {prompt.length.toLocaleString()} / {MAX_PROMPT_LENGTH.toLocaleString()}
            </span>
          </div>
        </div>
      )}

      {/* Approval Modal */}
      <ApprovalDialog
        approval={currentApproval}
        submitting={submittingApproval}
        onDecide={(id, decision, msg) => void handleApprovalDecide(id, decision, msg)}
      />

      {/* New Session Dialog */}
      <Dialog open={newDialogOpen} onOpenChange={setNewDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New coding session</DialogTitle>
            <DialogDescription>
              Start a Claude Code session scoped to this project directory.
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
                    {m}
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
              <Button variant="outline" onClick={() => setNewDialogOpen(false)}>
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
  );
}
