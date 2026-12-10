import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  Cpu,
  HardDrive,
  RefreshCw,
  Server,
  Users,
} from 'lucide-react';
import { adminApi } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
import { ErrorState } from '@/components/shared/ErrorState';
import { LoadingState } from '@/components/shared/LoadingState';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { formatDateTime, formatEstimatedUsd, formatNumber } from '@/lib/utils';

export function AdminDashboardPage() {
  const query = useQuery({
    queryKey: queryKeys.adminDashboard,
    queryFn: () => adminApi.dashboard(),
  });

  if (query.isPending) return <LoadingState label="Loading platform overview…" />;
  if (query.error) {
    return (
      <div className="p-6">
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      </div>
    );
  }

  const d = query.data;
  const totalWorkspaces = Object.values(d.workspaces).reduce((sum, n) => sum + n, 0);
  const notIsolated = d.runtime.isolation_level !== 'isolated';

  return (
    <div className="stagger mx-auto max-w-7xl space-y-6 p-6 lg:p-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-4xl font-bold tracking-tight"><span className="text-aurora">Platform Overview</span></h1>
          <p className="text-sm text-muted-foreground">
            Organization-wide health, runtime isolation status, and estimated usage.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh
        </Button>
      </div>

      {notIsolated && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-lg border border-amber-500/50 bg-amber-500/15 p-4 text-sm text-amber-900 dark:text-amber-200"
        >
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
          <div className="space-y-1">
            <div className="font-semibold">
              Warning: Runtime isolation level is &ldquo;{d.runtime.isolation_level}&rdquo; (not
              isolated)
            </div>
            <p className="text-xs opacity-90">
              Provider <code className="font-mono">{d.runtime.provider}</code> does not provide OS
              isolation between developers. Suitable for development and pilots only — production
              requires an <code className="font-mono">isolated</code> runtime provider (
              <code className="font-mono">
                isolation_required={String(d.runtime.isolation_required)}
              </code>
              ).
            </p>
          </div>
        </div>
      )}

      {/* KPI cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1.5">
              <Users className="h-3.5 w-3.5" /> Users
            </CardDescription>
            <CardTitle className="text-2xl">
              {d.users.active} / {d.users.total}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">Active / Total accounts</CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1.5">
              <HardDrive className="h-3.5 w-3.5" /> Workspaces
            </CardDescription>
            <CardTitle className="text-2xl">{totalWorkspaces}</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-1.5 text-xs">
            {Object.entries(d.workspaces).map(([st, count]) => (
              <Badge key={st} variant="secondary">
                {st}: {count}
              </Badge>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1.5">
              <Activity className="h-3.5 w-3.5" /> Active Sessions
            </CardDescription>
            <CardTitle className="text-2xl">{d.active_sessions}</CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            Running instances: {d.runtime.running_instances}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Month to Date (Estimated)</CardDescription>
            <CardTitle className="text-2xl">
              {formatEstimatedUsd(d.usage.month_to_date.estimated_cost_usd)}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            Today: {formatEstimatedUsd(d.usage.today.estimated_cost_usd)} est. ·{' '}
            {formatNumber(
              d.usage.month_to_date.input_tokens + d.usage.month_to_date.output_tokens,
            )}{' '}
            tokens
          </CardContent>
        </Card>
      </div>

      {/* Runtime & Gateway */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Cpu className="h-4 w-4 text-primary" />
              Runtime & Workers
            </CardTitle>
            <CardDescription>
              Provider: <code className="font-mono">{d.runtime.provider}</code> · Isolation:{' '}
              <StatusBadge status={d.runtime.isolation_level} />
            </CardDescription>
          </CardHeader>
          <CardContent>
            {d.runtime.workers.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                No external runtime workers registered (running in local single-process mode).
              </p>
            ) : (
              <div className="divide-y divide-border text-xs">
                {d.runtime.workers.map((w) => (
                  <div key={w.name} className="flex items-center justify-between py-2">
                    <div>
                      <div className="font-mono font-medium">{w.name}</div>
                      <div className="text-muted-foreground">
                        Last heartbeat: {formatDateTime(w.last_heartbeat_at)}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <StatusBadge status={w.isolation_level} />
                      <StatusBadge status={w.status} />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Server className="h-4 w-4 text-primary" />
              AI Gateway (LiteLLM)
            </CardTitle>
            <CardDescription>Live health reported by backend</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            <div className="flex items-center gap-2">
              <span className="text-muted-foreground">Status:</span>
              <StatusBadge status={d.gateway?.ok ? 'ACTIVE' : 'FAILED'} />
            </div>
            <pre className="max-h-40 overflow-auto rounded bg-muted/60 p-3 font-mono text-[11px]">
              {JSON.stringify(d.gateway, null, 2)}
            </pre>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
