import { useQuery } from '@tanstack/react-query';
import { BarChart3, Info } from 'lucide-react';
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
import { adminApi } from '@/api/endpoints';
import { useI18n } from '@/i18n';
import { queryKeys } from '@/api/queryKeys';
import { ErrorState } from '@/components/shared/ErrorState';
import { LoadingState } from '@/components/shared/LoadingState';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { SelectNative } from '@/components/ui/select-native';
import { formatEstimatedUsd, formatNumber } from '@/lib/utils';

export function AdminUsagePage() {
  const { t } = useI18n();
  const [days, setDays] = useState(30);

  const query = useQuery({
    queryKey: queryKeys.adminUsage({ days }),
    queryFn: () => adminApi.usage({ days }),
  });

  if (query.isPending) return <LoadingState label="Loading organization usage…" />;
  if (query.error) {
    return (
      <div className="p-6">
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      </div>
    );
  }

  const d = query.data;
  const chartData = d.daily.map((p) => ({
    day: p.day,
    tokens: p.input_tokens + p.output_tokens,
    estimatedUsd: Number.parseFloat(p.estimated_cost_usd) || 0,
  }));

  return (
    <div className="mx-auto max-w-[1440px] space-y-6 p-6 lg:p-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-[28px] font-semibold tracking-tight">{t('admin.usage')}</h1>
          <p className="text-sm text-muted-foreground">
            Aggregate token consumption and estimated costs by day, user, and model.
          </p>
        </div>
        <SelectNative
          aria-label="Days window"
          value={String(days)}
          onChange={(e) => setDays(Number(e.target.value))}
          className="w-36"
        >
          <option value="7">Last 7 days</option>
          <option value="30">Last 30 days</option>
          <option value="90">Last 90 days</option>
        </SelectNative>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Total Estimated Cost</CardDescription>
            <CardTitle className="text-2xl">
              {formatEstimatedUsd(d.totals.estimated_cost_usd)}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            {d.totals.api_requests} API requests
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Input / Output Tokens</CardDescription>
            <CardTitle className="text-2xl">
              {formatNumber(d.totals.input_tokens + d.totals.output_tokens)}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            {formatNumber(d.totals.input_tokens)} in · {formatNumber(d.totals.output_tokens)} out
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Cache Tokens</CardDescription>
            <CardTitle className="text-2xl">
              {formatNumber(d.totals.cache_read_tokens + d.totals.cache_creation_tokens)}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            {formatNumber(d.totals.cache_read_tokens)} read ·{' '}
            {formatNumber(d.totals.cache_creation_tokens)} create
          </CardContent>
        </Card>
      </div>

      <div className="flex items-start gap-2 rounded-md border border-border bg-muted/40 px-3.5 py-2.5 text-xs text-muted-foreground">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
        <span>{d.cost_note}</span>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <BarChart3 className="h-4 w-4 text-primary" />
            Daily Organization Usage
          </CardTitle>
        </CardHeader>
        <CardContent>
          {chartData.length === 0 ? (
            <div className="py-10 text-center text-xs text-muted-foreground">
              No daily usage recorded yet.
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

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>By User</CardTitle>
            <CardDescription>Month-to-date breakdown (estimated cost)</CardDescription>
          </CardHeader>
          <CardContent>
            {d.by_user.length === 0 ? (
              <p className="text-xs text-muted-foreground">No per-user records yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border text-muted-foreground">
                    <tr>
                      <th className="py-2">User</th>
                      <th className="py-2 text-right">Tokens</th>
                      <th className="py-2 text-right">Requests</th>
                      <th className="py-2 text-right">Est. Cost</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {d.by_user.map((u) => (
                      <tr key={u.user_id}>
                        <td className="py-2">
                          <div className="font-medium">{u.display_name}</div>
                          <div className="font-mono text-muted-foreground">@{u.username}</div>
                        </td>
                        <td className="py-2 text-right font-mono">
                          {formatNumber(u.input_tokens + u.output_tokens)}
                        </td>
                        <td className="py-2 text-right font-mono">{u.api_requests}</td>
                        <td className="py-2 text-right font-mono font-medium">
                          {formatEstimatedUsd(u.estimated_cost_usd)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>By Model</CardTitle>
            <CardDescription>Month-to-date breakdown (estimated cost)</CardDescription>
          </CardHeader>
          <CardContent>
            {d.by_model.length === 0 ? (
              <p className="text-xs text-muted-foreground">No per-model records yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border text-muted-foreground">
                    <tr>
                      <th className="py-2">Model</th>
                      <th className="py-2 text-right">Tokens</th>
                      <th className="py-2 text-right">Requests</th>
                      <th className="py-2 text-right">Est. Cost</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {d.by_model.map((m) => (
                      <tr key={m.model}>
                        <td className="py-2 font-mono font-medium">{m.model}</td>
                        <td className="py-2 text-right font-mono">
                          {formatNumber(m.input_tokens + m.output_tokens)}
                        </td>
                        <td className="py-2 text-right font-mono">{m.api_requests}</td>
                        <td className="py-2 text-right font-mono font-medium">
                          {formatEstimatedUsd(m.estimated_cost_usd)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
