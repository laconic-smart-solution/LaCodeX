import { useQuery } from '@tanstack/react-query';
import { BarChart3, Coins, Info } from 'lucide-react';
import { useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { usageApi } from '@/api/endpoints';
import { useI18n } from '@/i18n';
import { queryKeys } from '@/api/queryKeys';
import type { UsageRecordOut } from '@/api/types';
import { CopyId } from '@/components/shared/CopyId';
import { type ColumnDef, DataTable } from '@/components/shared/DataTable';
import { ErrorState } from '@/components/shared/ErrorState';
import { LoadingState } from '@/components/shared/LoadingState';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';
import { SelectNative } from '@/components/ui/select-native';
import { formatCreditUsd, formatDateTime, formatEstimatedUsd, formatNumber } from '@/lib/utils';

const HISTORY_LIMIT = 25;

export function UsagePage() {
  const { t } = useI18n();
  const [days, setDays] = useState(30);
  const [since, setSince] = useState('');
  const [until, setUntil] = useState('');
  const [sessionId, setSessionId] = useState('');
  const [offset, setOffset] = useState(0);

  const summaryQuery = useQuery({
    queryKey: queryKeys.usageMe(days),
    queryFn: () => usageApi.me(days),
  });

  const historyParams = {
    since: since ? new Date(since).toISOString() : undefined,
    until: until ? new Date(until).toISOString() : undefined,
    sessionId: sessionId.trim() || undefined,
    limit: HISTORY_LIMIT,
    offset,
  };

  const historyQuery = useQuery({
    queryKey: queryKeys.usageHistory(historyParams),
    queryFn: () => usageApi.history(historyParams),
  });

  const columns: ColumnDef<UsageRecordOut>[] = [
    {
      key: 'occurred_at',
      header: 'Time',
      cell: (r) => <span className="whitespace-nowrap text-xs">{formatDateTime(r.occurred_at)}</span>,
    },
    {
      key: 'model',
      header: 'Model',
      cell: (r) => <span className="font-mono text-xs">{r.model}</span>,
    },
    {
      key: 'session_id',
      header: 'Session',
      cell: (r) => <CopyId id={r.session_id} />,
    },
    {
      key: 'tokens',
      header: 'Tokens (In / Out)',
      cell: (r) => (
        <span className="font-mono text-xs">
          {formatNumber(r.input_tokens)} / {formatNumber(r.output_tokens)}
        </span>
      ),
    },
    {
      key: 'cache',
      header: 'Cache (Read / Create)',
      cell: (r) => (
        <span className="font-mono text-xs text-muted-foreground">
          {formatNumber(r.cache_read_tokens)} / {formatNumber(r.cache_creation_tokens)}
        </span>
      ),
    },
    {
      key: 'cost',
      header: 'Estimated Cost',
      cell: (r) => (
        <span className="font-mono text-xs font-medium">
          {formatEstimatedUsd(r.estimated_cost_usd)} est.
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      cell: (r) => <StatusBadge status={r.request_status} />,
    },
  ];

  const data = summaryQuery.data;
  const chartData = (data?.daily ?? []).map((d) => ({
    day: d.day,
    tokens: d.input_tokens + d.output_tokens,
    estimatedUsd: Number.parseFloat(d.estimated_cost_usd) || 0,
  }));

  const budgetPct = data ? Math.min(100, data.budget.used_ratio * 100) : 0;

  return (
    <div className="mx-auto max-w-[1440px] space-y-6 p-6 lg:p-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-[28px] font-semibold tracking-tight">{t('usage.title')}</h1>
          <p className="text-sm text-muted-foreground">{t('usage.subtitle')}</p>
        </div>
        <SelectNative
          aria-label={t('usage.range')}
          value={String(days)}
          onChange={(e) => setDays(Number(e.target.value))}
          className="w-36"
        >
          <option value="7">{t('usage.days7')}</option>
          <option value="30">{t('usage.days30')}</option>
          <option value="90">{t('usage.days90')}</option>
        </SelectNative>
      </div>

      {summaryQuery.isPending ? (
        <LoadingState label={t('usage.loading')} />
      ) : summaryQuery.error ? (
        <ErrorState error={summaryQuery.error} onRetry={() => void summaryQuery.refetch()} />
      ) : data ? (
        <>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Credit balance</CardDescription>
                <CardTitle className="text-2xl">
                  {formatCreditUsd(data.credit_balance_usd)}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                USD · Top-ups minus usage since your first top-up
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Today (Estimated)</CardDescription>
                <CardTitle className="text-2xl">
                  {formatEstimatedUsd(data.today.estimated_cost_usd)}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                {formatNumber(data.today.input_tokens + data.today.output_tokens)} tokens ·{' '}
                {data.today.api_requests} API requests
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Month to Date (Estimated)</CardDescription>
                <CardTitle className="text-2xl">
                  {formatEstimatedUsd(data.month_to_date.estimated_cost_usd)}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                {formatNumber(data.month_to_date.input_tokens + data.month_to_date.output_tokens)}{' '}
                tokens · {data.month_to_date.api_requests} API requests
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <Coins className="h-3.5 w-3.5" />
                  Monthly Budget (Estimated)
                </CardDescription>
                <CardTitle className="text-2xl">
                  {formatEstimatedUsd(data.budget.monthly_budget_usd)}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                <Progress
                  value={budgetPct}
                  indicatorClassName={
                    data.budget.exceeded
                      ? 'bg-destructive'
                      : budgetPct > 80
                        ? 'bg-amber-500'
                        : undefined
                  }
                />
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>{(data.budget.used_ratio * 100).toFixed(1)}% used</span>
                  {data.budget.exceeded && (
                    <span className="font-semibold text-destructive">Exceeded</span>
                  )}
                </div>
              </CardContent>
            </Card>
          </div>

          <div className="flex items-start gap-2 rounded-md border border-border bg-muted/40 px-3.5 py-2.5 text-xs text-muted-foreground">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
            <span>{data.cost_note}</span>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <BarChart3 className="h-4 w-4 text-primary" />
                Daily Tokens & Estimated Cost
              </CardTitle>
              <CardDescription>Last {days} days (UTC day buckets)</CardDescription>
            </CardHeader>
            <CardContent>
              {chartData.length === 0 ? (
                <div className="py-12 text-center text-xs text-muted-foreground">
                  No daily usage recorded in the selected window.
                </div>
              ) : (
                <div className="h-72 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={chartData}>
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                      <XAxis dataKey="day" tick={{ fontSize: 11 }} />
                      <YAxis yAxisId="left" tick={{ fontSize: 11 }} />
                      <YAxis
                        yAxisId="right"
                        orientation="right"
                        tickFormatter={(v: number) => `$${v.toFixed(2)}`}
                        tick={{ fontSize: 11 }}
                      />
                      <Tooltip />
                      <Legend />
                      <Bar yAxisId="left" dataKey="tokens" name="Tokens" fill="#8f80ff" radius={[6, 6, 0, 0]} />
                      <Bar
                        yAxisId="right"
                        dataKey="estimatedUsd"
                        name="Estimated USD"
                        fill="#4b4e5c"
                    radius={[6, 6, 0, 0]}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </CardContent>
          </Card>
        </>
      ) : null}

      {/* Usage History Table */}
      <Card>
        <CardHeader>
          <CardTitle>Usage History</CardTitle>
          <CardDescription>Per-turn model usage records (costs are estimated)</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-2 sm:grid-cols-4">
            <div className="space-y-1">
              <label htmlFor="usage-since" className="text-xs font-medium text-muted-foreground">
                Since
              </label>
              <Input
                id="usage-since"
                type="datetime-local"
                value={since}
                onChange={(e) => {
                  setSince(e.target.value);
                  setOffset(0);
                }}
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="usage-until" className="text-xs font-medium text-muted-foreground">
                Until
              </label>
              <Input
                id="usage-until"
                type="datetime-local"
                value={until}
                onChange={(e) => {
                  setUntil(e.target.value);
                  setOffset(0);
                }}
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="usage-session" className="text-xs font-medium text-muted-foreground">
                Session ID
              </label>
              <Input
                id="usage-session"
                placeholder="UUID filter…"
                value={sessionId}
                onChange={(e) => {
                  setSessionId(e.target.value);
                  setOffset(0);
                }}
              />
            </div>
            <div className="flex items-end">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setSince('');
                  setUntil('');
                  setSessionId('');
                  setOffset(0);
                }}
              >
                Clear filters
              </Button>
            </div>
          </div>

          <DataTable
            columns={columns}
            items={historyQuery.data?.items ?? []}
            total={historyQuery.data?.total ?? 0}
            limit={HISTORY_LIMIT}
            offset={offset}
            onPageChange={setOffset}
            getRowKey={(r) => r.id}
            isLoading={historyQuery.isPending}
            error={historyQuery.error}
            onRetry={() => void historyQuery.refetch()}
            emptyTitle="No usage records"
            emptyDescription="Usage records appear here after Claude Code turns complete."
          />
        </CardContent>
      </Card>
    </div>
  );
}
