import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  Archive,
  ArrowUpRight,
  Coins,
  FolderKanban,
  HardDrive,
  Laptop,
  MessageSquare,
  Play,
  Plus,
  RefreshCw,
  Square,
  TrendingUp,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useState } from 'react';
import { Link, Navigate } from 'react-router';
import { isApiError } from '@/api/client';
import { projectsApi, sessionsApi, usageApi, workspacesApi } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
import { useAuth } from '@/auth/AuthProvider';
import { useI18n } from '@/i18n';
import { EmptyState } from '@/components/shared/EmptyState';
import { ErrorState } from '@/components/shared/ErrorState';
import { LoadingState } from '@/components/shared/LoadingState';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { NewLocalSessionDialog } from '@/features/local/NewLocalSessionDialog';
import { getDesktop } from '@/platform/desktop';
import {
  formatBytes,
  formatDateTime,
  formatEstimatedUsd,
  formatNumber,
  formatRelativeTime,
} from '@/lib/utils';
import { useUiStore } from '@/stores/ui';


interface StatTileProps {
  icon: LucideIcon;
  label: string;
  value: number;
  format: (n: number) => string;
  sub?: string;
}

function StatTile({ icon: Icon, label, value, format, sub }: StatTileProps) {
  return (
    <div className="spotlight rounded-xl border border-border bg-card p-5">
      <div className="flex items-center justify-between text-muted-foreground">
        <span className="text-xs font-medium">{label}</span>
        <Icon className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
      </div>
      <div className="mt-3 font-display text-[26px] font-semibold leading-none tracking-tight">{format(value)}</div>
      {sub && <div className="mt-2 truncate text-xs text-muted-foreground">{sub}</div>}
    </div>
  );
}

export function DashboardPage() {
  const { t } = useI18n();
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const addToast = useUiStore((s) => s.addToast);

  const canCode = can('coding:use');
  const canLocal = can('local:sessions') && Boolean(getDesktop());
  const [localDialogOpen, setLocalDialogOpen] = useState(false);

  const statusQuery = useQuery({
    queryKey: queryKeys.workspaceStatus,
    queryFn: () => workspacesApi.status(),
    enabled: canCode,
  });

  const backupsQuery = useQuery({
    queryKey: queryKeys.workspaceBackups,
    queryFn: () => workspacesApi.listBackups(),
    enabled: canCode,
  });

  const projectsQuery = useQuery({
    queryKey: queryKeys.projects({ limit: 6, offset: 0 }),
    queryFn: () => projectsApi.list({ limit: 6, offset: 0 }),
    enabled: canCode,
  });

  const sessionsQuery = useQuery({
    queryKey: queryKeys.sessions({ limit: 6, offset: 0 }),
    queryFn: () => sessionsApi.list({ limit: 6, offset: 0 }),
    enabled: canCode,
  });

  const usageQuery = useQuery({
    queryKey: queryKeys.usageMe(30),
    queryFn: () => usageApi.me(30),
    enabled: canCode,
  });

  const startMutation = useMutation({
    mutationFn: () => workspacesApi.start(),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.workspaceStatus });
      addToast({ title: 'Workspace started', variant: 'success' });
    },
    onError: (err) => {
      addToast({
        title: 'Could not start workspace',
        description: isApiError(err) ? err.message : 'Unexpected error',
        requestId: isApiError(err) ? err.requestId : null,
        variant: 'error',
      });
    },
  });

  const stopMutation = useMutation({
    mutationFn: () => workspacesApi.stop(),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.workspaceStatus });
      addToast({ title: 'Workspace stopped', variant: 'success' });
    },
    onError: (err) => {
      const isConflict = isApiError(err) && (err.status === 409 || err.code === 'CONFLICT');
      addToast({
        title: isConflict ? 'Active sessions must be stopped first' : 'Could not stop workspace',
        description: isConflict
          ? 'Your workspace cannot be stopped while coding sessions are active. Stop all active sessions and try again.'
          : isApiError(err)
            ? err.message
            : 'Unexpected error',
        requestId: isApiError(err) ? err.requestId : null,
        variant: isConflict ? 'warning' : 'error',
      });
    },
  });

  const backupMutation = useMutation({
    mutationFn: () => workspacesApi.createBackup(),
    onSuccess: (backup) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.workspaceBackups });
      addToast({
        title: 'Backup created',
        description: `${backup.file_name} (${formatBytes(backup.size_bytes)})`,
        variant: 'success',
      });
    },
    onError: (err) => {
      addToast({
        title: 'Backup failed',
        description: isApiError(err) ? err.message : 'Unexpected error',
        requestId: isApiError(err) ? err.requestId : null,
        variant: 'error',
      });
    },
  });

  if (!canCode) {
    if (can('admin:dashboard')) return <Navigate to="/admin" replace />;
    return <Navigate to="/usage" replace />;
  }

  const ws = statusQuery.data;
  const storagePct =
    ws && ws.storage_quota_bytes > 0
      ? Math.min(100, (ws.storage_used_bytes / ws.storage_quota_bytes) * 100)
      : 0;

  const budget = usageQuery.data?.budget;
  const budgetPct = budget ? Math.min(100, budget.used_ratio * 100) : 0;

  return (
    <div className="mx-auto max-w-[1440px] space-y-6 p-6 lg:p-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="font-display text-[28px] font-semibold tracking-tight">{t('home.title')}</h1>
          <p className="text-sm text-muted-foreground">{t('home.subtitle')}</p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              void queryClient.invalidateQueries({ queryKey: queryKeys.workspaceStatus });
              void queryClient.invalidateQueries({ queryKey: queryKeys.workspaceBackups });
              void queryClient.invalidateQueries({ queryKey: queryKeys.projects({ limit: 6, offset: 0 }) });
              void queryClient.invalidateQueries({ queryKey: queryKeys.sessions({ limit: 6, offset: 0 }) });
              void queryClient.invalidateQueries({ queryKey: queryKeys.usageMe(30) });
            }}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            {t('home.refresh')}
          </Button>
          {canLocal && (
            <Button variant="outline" size="sm" onClick={() => setLocalDialogOpen(true)}>
              <Laptop className="h-3.5 w-3.5" />
              {t('nav.onThisComputer')}
            </Button>
          )}
          <Button asChild size="sm">
            <Link to="/projects">
              <Plus className="h-3.5 w-3.5" />
              {t('nav.projects')}
            </Link>
          </Button>
        </div>
      </div>

      {/* Isolation notice */}
      {ws && ws.isolation_level !== 'isolated' && (
        <div
          role="note"
          className="flex items-center gap-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-800 dark:text-amber-200"
        >
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>
            Runtime isolation level is <strong className="font-mono">{ws.isolation_level}</strong>{' '}
            (provider: <code className="font-mono">{ws.runtime_provider}</code>). Local process
            isolation is intended for development and pilots only.
          </span>
        </div>
      )}

      {/* Live KPI strip */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatTile
          icon={Activity}
          label={t('home.activeSessions')}
          value={ws?.active_sessions ?? 0}
          format={(n) => Math.round(n).toString()}
          sub={ws ? t('home.workspaceState', { status: ws.status.toLowerCase() }) : t('home.loading')}
        />
        <StatTile
          icon={FolderKanban}
          label={t('nav.projects')}
          value={projectsQuery.data?.total ?? projectsQuery.data?.items.length ?? 0}
          format={(n) => Math.round(n).toString()}
          sub={t('home.openToCode')}
        />
        <StatTile
          icon={Coins}
          label={t('home.month')}
          value={Number(usageQuery.data?.month_to_date.estimated_cost_usd ?? 0)}
          format={(n) => `$${n.toFixed(2)}`}
          sub={budget ? t('home.budgetOf', { pct: (budget.used_ratio * 100).toFixed(1) }) : t('home.loading')}
        />
        <StatTile
          icon={HardDrive}
          label={t('home.storage')}
          value={storagePct}
          format={(n) => `${n.toFixed(1)}%`}
          sub={
            ws
              ? t('home.storageOf', {
                  used: formatBytes(ws.storage_used_bytes),
                  quota: formatBytes(ws.storage_quota_bytes),
                })
              : t('home.loading')
          }
        />
      </div>

      {/* Top Row: Workspace Status + Monthly Usage */}
      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader className="flex flex-row items-start justify-between space-y-0">
            <div>
              <CardTitle className="flex items-center gap-2">
                <HardDrive className="h-4 w-4 text-primary" />
                {t('home.statusTitle')}
              </CardTitle>
              <CardDescription>{t('home.statusDesc')}</CardDescription>
            </div>
            {ws && <StatusBadge status={ws.status} />}
          </CardHeader>
          <CardContent className="space-y-4">
            {statusQuery.isPending ? (
              <LoadingState />
            ) : statusQuery.error ? (
              <ErrorState error={statusQuery.error} onRetry={() => void statusQuery.refetch()} />
            ) : ws ? (
              <>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-muted-foreground">Storage used</span>
                    <span className="font-medium">
                      {formatBytes(ws.storage_used_bytes)} / {formatBytes(ws.storage_quota_bytes)} (
                      {storagePct.toFixed(1)}%)
                    </span>
                  </div>
                  <Progress
                    value={storagePct}
                    indicatorClassName={storagePct > 90 ? 'bg-destructive' : undefined}
                  />
                </div>

                <div className="grid grid-cols-3 gap-2 rounded-lg border border-border bg-muted p-3 text-xs">
                  <div>
                    <div className="text-muted-foreground">Active sessions</div>
                    <div className="mt-0.5 text-base font-semibold">{ws.active_sessions}</div>
                  </div>
                  <div>
                    <div className="text-muted-foreground">Provider</div>
                    <div className="mt-0.5 font-mono font-medium">{ws.runtime_provider}</div>
                  </div>
                  <div>
                    <div className="text-muted-foreground">Isolation</div>
                    <div className="mt-0.5">
                      <StatusBadge status={ws.isolation_level} />
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={startMutation.isPending || ws.status === 'RUNNING'}
                    onClick={() => startMutation.mutate()}
                  >
                    <Play className="h-3.5 w-3.5" />
                    {startMutation.isPending ? 'Starting…' : 'Start workspace'}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={stopMutation.isPending || ws.status === 'STOPPED'}
                    onClick={() => stopMutation.mutate()}
                    title={
                      ws.active_sessions > 0
                        ? 'Stop active coding sessions before stopping workspace'
                        : undefined
                    }
                  >
                    <Square className="h-3.5 w-3.5" />
                    {stopMutation.isPending ? 'Stopping…' : 'Stop workspace'}
                  </Button>
                  {ws.active_sessions > 0 && (
                    <span className="text-[11px] text-muted-foreground">
                      Stop active sessions before stopping workspace
                    </span>
                  )}
                </div>
              </>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-start justify-between space-y-0">
            <div>
              <CardTitle className="flex items-center gap-2">
                <TrendingUp className="h-4 w-4 text-primary" />
                Usage Summary (Estimated)
              </CardTitle>
              <CardDescription>Today and month-to-date AI usage</CardDescription>
            </div>
            <Button asChild variant="ghost" size="xs">
              <Link to="/usage">Details →</Link>
            </Button>
          </CardHeader>
          <CardContent className="space-y-4">
            {usageQuery.isPending ? (
              <LoadingState />
            ) : usageQuery.error ? (
              <ErrorState error={usageQuery.error} onRetry={() => void usageQuery.refetch()} />
            ) : usageQuery.data ? (
              <>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-muted-foreground">Monthly budget (estimated)</span>
                    <span className="font-medium">
                      {formatEstimatedUsd(usageQuery.data.budget.month_to_date_estimated_usd)} /{' '}
                      {formatEstimatedUsd(usageQuery.data.budget.monthly_budget_usd)} (
                      {(usageQuery.data.budget.used_ratio * 100).toFixed(1)}%)
                    </span>
                  </div>
                  <Progress
                    value={budgetPct}
                    indicatorClassName={
                      usageQuery.data.budget.exceeded
                        ? 'bg-destructive'
                        : budgetPct > 80
                          ? 'bg-amber-500'
                          : undefined
                    }
                  />
                  {usageQuery.data.budget.exceeded && (
                    <p className="text-xs font-medium text-destructive">
                      Monthly budget limit reached. New agent turns will be blocked.
                    </p>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div className="rounded-lg border border-border bg-muted p-3 transition-colors hover:border-input">
                    <div className="text-muted-foreground">Today (est.)</div>
                    <div className="mt-0.5 font-display text-xl font-semibold">
                      {formatEstimatedUsd(usageQuery.data.today.estimated_cost_usd)}
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      {formatNumber(
                        usageQuery.data.today.input_tokens + usageQuery.data.today.output_tokens,
                      )}{' '}
                      tokens · {usageQuery.data.today.api_requests} req
                    </div>
                  </div>
                  <div className="rounded-lg border border-border bg-muted p-3 transition-colors hover:border-input">
                    <div className="text-muted-foreground">Month to date (est.)</div>
                    <div className="mt-0.5 font-display text-xl font-semibold">
                      {formatEstimatedUsd(usageQuery.data.month_to_date.estimated_cost_usd)}
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      {formatNumber(
                        usageQuery.data.month_to_date.input_tokens +
                          usageQuery.data.month_to_date.output_tokens,
                      )}{' '}
                      tokens · {usageQuery.data.month_to_date.api_requests} req
                    </div>
                  </div>
                </div>
              </>
            ) : null}
          </CardContent>
        </Card>
      </div>

      {/* Middle Row: Recent Projects & Recent Sessions */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0">
            <div>
              <CardTitle className="flex items-center gap-2">
                <FolderKanban className="h-4 w-4 text-primary" />
                Recent Projects
              </CardTitle>
              <CardDescription>Open a project in the 3-pane IDE</CardDescription>
            </div>
            <Button asChild variant="ghost" size="xs">
              <Link to="/projects">View all →</Link>
            </Button>
          </CardHeader>
          <CardContent>
            {projectsQuery.isPending ? (
              <LoadingState />
            ) : projectsQuery.error ? (
              <ErrorState error={projectsQuery.error} onRetry={() => void projectsQuery.refetch()} />
            ) : projectsQuery.data.items.length === 0 ? (
              <EmptyState
                title="No projects yet"
                description="Create your first project to browse files, edit code, and run Claude Code sessions."
                action={
                  <Button asChild size="sm">
                    <Link to="/projects">Create project</Link>
                  </Button>
                }
              />
            ) : (
              <div className="divide-y divide-border">
                {projectsQuery.data.items.map((project) => (
                  <Link
                    key={project.id}
                    to={`/projects/${project.id}`}
                    className="group -mx-2 flex items-center justify-between gap-3 rounded-lg px-2 py-2.5 transition-colors duration-150 hover:bg-accent"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium text-foreground">
                        {project.name}
                      </div>
                      <div className="truncate text-xs text-muted-foreground">
                        {project.description || project.slug}
                      </div>
                    </div>
                    <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
                      {formatRelativeTime(project.updated_at)}
                      <ArrowUpRight
                        className="h-3.5 w-3.5 -translate-x-1 opacity-0 transition-[opacity,transform] duration-150 group-hover:translate-x-0 group-hover:opacity-100"
                        aria-hidden="true"
                      />
                    </span>
                  </Link>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <MessageSquare className="h-4 w-4 text-primary" />
              Recent Coding Sessions
            </CardTitle>
            <CardDescription>Resume or inspect recent Claude Code turns</CardDescription>
          </CardHeader>
          <CardContent>
            {sessionsQuery.isPending ? (
              <LoadingState />
            ) : sessionsQuery.error ? (
              <ErrorState error={sessionsQuery.error} onRetry={() => void sessionsQuery.refetch()} />
            ) : sessionsQuery.data.items.filter((session) => canLocal || session.location !== 'local').length === 0 ? (
              <EmptyState
                title="No coding sessions yet"
                description="Open a project and start a new session in the Chat panel."
              />
            ) : (
              <div className="divide-y divide-border">
                {sessionsQuery.data.items
                  .filter((session) => canLocal || session.location !== 'local')
                  .map((session) => {
                    const isLocal = session.location === 'local';
                    const href = isLocal
                      ? `/local/${session.id}`
                      : `/projects/${session.project_id}?session=${session.id}`;
                    return (
                      <Link
                        key={session.id}
                        to={href}
                        className="group -mx-2 flex items-center justify-between gap-3 rounded-lg px-2 py-2.5 transition-colors duration-150 hover:bg-accent"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 truncate text-sm font-medium text-foreground">
                            {isLocal && (
                              <Laptop className="h-3.5 w-3.5 shrink-0 text-primary" aria-label="On this computer" />
                            )}
                            <span className="truncate">{session.title || 'Untitled session'}</span>
                          </div>
                          <div className="flex items-center gap-2 text-xs text-muted-foreground">
                            <span className="font-mono">{session.model}</span>
                            <span>·</span>
                            <span>{isLocal ? 'On this computer' : `${session.turn_count} turns`}</span>
                            <span>·</span>
                            <span>{formatEstimatedUsd(session.estimated_cost_usd)} est.</span>
                          </div>
                        </div>
                        <StatusBadge status={session.status} />
                      </Link>
                    );
                  })}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Backups */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Archive className="h-4 w-4 text-primary" />
              Workspace Backups
            </CardTitle>
            <CardDescription>Zip snapshots of your personal workspace</CardDescription>
          </div>
          <Button
            size="sm"
            variant="outline"
            disabled={backupMutation.isPending}
            onClick={() => backupMutation.mutate()}
          >
            <Archive className="h-3.5 w-3.5" />
            {backupMutation.isPending ? 'Creating backup…' : 'Back up now'}
          </Button>
        </CardHeader>
        <CardContent>
          {backupsQuery.isPending ? (
            <LoadingState />
          ) : backupsQuery.error ? (
            <ErrorState error={backupsQuery.error} onRetry={() => void backupsQuery.refetch()} />
          ) : backupsQuery.data.length === 0 ? (
            <EmptyState
              title="No backups yet"
              description='Click "Back up now" to create a downloadable snapshot on the server.'
            />
          ) : (
            <div className="divide-y divide-border text-sm">
              {backupsQuery.data.map((b) => (
                <div key={b.file_name} className="flex items-center justify-between py-2">
                  <div className="flex items-center gap-2 font-mono text-xs">
                    <span>{b.file_name}</span>
                    <Badge variant="secondary">{formatBytes(b.size_bytes)}</Badge>
                  </div>
                  <span className="text-xs text-muted-foreground">
                    {formatDateTime(b.created_at)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
      {canLocal && (
        <NewLocalSessionDialog open={localDialogOpen} onOpenChange={setLocalDialogOpen} />
      )}
    </div>
  );
}
