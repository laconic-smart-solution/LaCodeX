import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Plus } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { adminApi, pricingApi } from '@/api/endpoints';
import type { AdminBillingPayment } from '@/api/endpoints/admin';
import { queryKeys } from '@/api/queryKeys';
import type { ProjectOut, SessionOut } from '@/api/types';
import { useAuth } from '@/auth/AuthProvider';
import { type ColumnDef, DataTable } from '@/components/shared/DataTable';
import { ErrorState } from '@/components/shared/ErrorState';
import { LoadingState } from '@/components/shared/LoadingState';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { normalizeCurrency } from '@/lib/currency';
import { formatCreditUsd, formatEstimatedUsd, formatShortDate } from '@/lib/utils';
import { useUiStore } from '@/stores/ui';

const PAGE_SIZE = 25;

export function AdminUserDetailPage() {
  const { userId = '' } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const canWrite = useAuth().can('users:write');
  const addToast = useUiStore((state) => state.addToast);
  const [topUp, setTopUp] = useState<{ amount: string; requestId: string } | null>(null);
  const amount = topUp?.amount ?? '';
  const validAmount = /^\d+(\.\d{1,2})?$/.test(amount) && Number(amount) >= 1 && Number(amount) <= 100000;
  const [projectOffset, setProjectOffset] = useState(0);
  const [sessionOffset, setSessionOffset] = useState(0);
  const [receiving, setReceiving] = useState<AdminBillingPayment | null>(null);
  const pricingQuery = useQuery({ queryKey: queryKeys.pricing, queryFn: () => pricingApi.get() });
  const currency = normalizeCurrency(pricingQuery.data?.page.currency);

  const userQuery = useQuery({
    queryKey: queryKeys.adminUser(userId),
    queryFn: () => adminApi.user(userId),
    enabled: Boolean(userId),
  });
  const activityQuery = useQuery({
    queryKey: queryKeys.adminUserActivity(userId),
    queryFn: () => adminApi.userActivity(userId),
    enabled: Boolean(userId),
  });
  const projectsQuery = useQuery({
    queryKey: queryKeys.adminUserProjects(userId, { limit: PAGE_SIZE, offset: projectOffset }),
    queryFn: () => adminApi.userProjects(userId, { limit: PAGE_SIZE, offset: projectOffset }),
    enabled: Boolean(userId),
  });
  const sessionsQuery = useQuery({
    queryKey: queryKeys.adminUserSessions(userId, { limit: PAGE_SIZE, offset: sessionOffset }),
    queryFn: () => adminApi.userSessions(userId, { limit: PAGE_SIZE, offset: sessionOffset }),
    enabled: Boolean(userId),
  });
  const paymentsQuery = useQuery({
    queryKey: queryKeys.adminUserPayments(userId),
    queryFn: () => adminApi.userPayments(userId),
    enabled: Boolean(userId),
  });
  const refreshBilling = () => Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.adminUserPayments(userId) }),
    queryClient.invalidateQueries({ queryKey: queryKeys.adminUserActivity(userId) }),
    queryClient.invalidateQueries({ queryKey: ['usage', 'me'] }),
    queryClient.invalidateQueries({ queryKey: ['admin', 'audit-logs'] }),
  ]);
  const manualPayment = useMutation({
    mutationFn: (draft: { amount: string; requestId: string }) =>
      adminApi.manualTopUp(userId, draft.amount, draft.requestId),
    onSuccess: async (payment) => {
      setTopUp(null);
      addToast({ title: `Added $${payment.amount} to @${userQuery.data?.username}`, variant: 'success' });
      await refreshBilling();
    },
  });
  const receivePayment = useMutation({
    mutationFn: (reference: string) => adminApi.receivePayment(userId, reference),
    onSuccess: async () => {
      setReceiving(null);
      await refreshBilling();
    },
  });

  const paymentColumns: ColumnDef<AdminBillingPayment>[] = [
    {
      key: 'label',
      header: 'Transaction',
      cell: (payment) => (
        <div>
          <div className="font-medium">{payment.label}</div>
          <div className="break-all font-mono text-xs text-muted-foreground">{payment.reference}</div>
        </div>
      ),
    },
    {
      key: 'amount',
      header: 'Amount',
      cell: (payment) => (
        <span className="font-mono text-xs">
          {payment.amount} {payment.currency}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      cell: (payment) => <StatusBadge status={payment.status} />,
    },
    {
      key: 'created',
      header: 'Created',
      cell: (payment) => (
        <div className="text-xs text-muted-foreground">
          <time dateTime={payment.created_at}>
            {payment.timezone === 'UTC'
              ? new Date(payment.created_at).toISOString().slice(0, 19).replace('T', ' ') + ' UTC'
              : formatShortDate(payment.created_at)}
          </time>
          {payment.paid_at && <div>Paid {formatShortDate(payment.paid_at)}</div>}
        </div>
      ),
    },
    {
      key: 'receive',
      header: '',
      cell: (payment) =>
        payment.status === 'PAID' && canWrite ? (
          <Button
            variant="outline"
            size="xs"
            onClick={(event) => {
              event.stopPropagation();
              setReceiving(payment);
            }}
          >
            Received
          </Button>
        ) : (
          <span className="text-xs text-muted-foreground">
            {payment.kind === 'manual_topup' ? (
              payment.received_by ? <span title={payment.received_by}>Admin</span> : 'System'
            ) : payment.status === 'RECEIVED' ? 'Received' : null}
          </span>
        ),
    },
  ];

  const projectColumns: ColumnDef<ProjectOut>[] = [
    {
      key: 'name',
      header: 'Project',
      cell: (project) => (
        <div>
          <div className="font-medium text-foreground">{project.name}</div>
          <div className="font-mono text-xs text-muted-foreground">{project.slug}</div>
        </div>
      ),
    },
    {
      key: 'repo',
      header: 'Repository',
      cell: (project) =>
        project.repository ? (
          <span className="text-xs">{project.repository.full_name}</span>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        ),
    },
    {
      key: 'updated',
      header: 'Updated',
      cell: (project) => <span className="text-xs text-muted-foreground">{formatShortDate(project.updated_at)}</span>,
    },
  ];

  const sessionColumns: ColumnDef<SessionOut>[] = [
    {
      key: 'title',
      header: 'Session',
      cell: (session) => (
        <div>
          <div className="font-medium text-foreground">{session.title}</div>
          <div className="text-xs text-muted-foreground">
            {session.location === 'local' ? 'On this computer' : 'Server'} · {session.model}
          </div>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      cell: (session) => <StatusBadge status={session.status} />,
    },
    {
      key: 'turns',
      header: 'Turns',
      cell: (session) => <span className="font-mono text-xs">{session.turn_count}</span>,
    },
    {
      key: 'cost',
      header: 'Estimated cost',
      cell: (session) => (
        <span className="font-mono text-xs">{formatEstimatedUsd(session.estimated_cost_usd)} est.</span>
      ),
    },
    {
      key: 'activity',
      header: 'Last activity',
      cell: (session) => (
        <span className="text-xs text-muted-foreground">{formatShortDate(session.last_activity_at)}</span>
      ),
    },
    {
      key: 'chat',
      header: '',
      cell: (session) => (
        <Button
          variant="outline"
          size="xs"
          onClick={(event) => {
            event.stopPropagation();
            navigate(`/admin/users/${userId}/sessions/${session.id}`);
          }}
        >
          View chat
        </Button>
      ),
    },
  ];

  if (userQuery.isPending) return <LoadingState label="Loading user…" />;
  if (userQuery.error || !userQuery.data) {
    return <ErrorState error={userQuery.error} title="Could not load this user" onRetry={() => void userQuery.refetch()} />;
  }

  const user = userQuery.data;

  return (
    <div className="mx-auto max-w-[1440px] space-y-6 p-6 lg:p-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link to="/admin/users" className="mb-2 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-3.5 w-3.5" />
            Users
          </Link>
          <h1 className="font-display text-[28px] font-semibold tracking-tight">{user.display_name}</h1>
          <p className="text-sm text-muted-foreground">
            @{user.username} · {user.email}
          </p>
        </div>
        <div className="flex flex-wrap gap-1">
          {user.roles.map((role) => (
            <Badge key={role} variant="secondary">
              {role}
            </Badge>
          ))}
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Projects</CardDescription>
            <CardTitle className="text-2xl">{activityQuery.data?.project_count ?? '—'}</CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Sessions</CardDescription>
            <CardTitle className="text-2xl">{activityQuery.data?.session_count ?? '—'}</CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Estimated cost</CardDescription>
            <CardTitle className="text-2xl">
              {activityQuery.data ? `${formatEstimatedUsd(activityQuery.data.estimated_cost_usd)} est.` : '—'}
            </CardTitle>
          </CardHeader>
        </Card>
      </div>

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 pb-3">
          <div>
            <CardTitle className="text-base">Billing & payments</CardTitle>
            <CardDescription>Manual top-ups are credited immediately. Confirm Payni payments after receipt.</CardDescription>
          </div>
          <div className="flex items-center gap-4">
            <div className="text-right">
              <div className="text-xs text-muted-foreground">Credit balance</div>
              <div className="text-xl font-semibold tabular-nums">
                {formatCreditUsd(activityQuery.data?.credit_balance_usd)}
              </div>
            </div>
            {canWrite && (
              <Button size="sm" disabled={manualPayment.isPending} onClick={() => {
                manualPayment.reset();
                setTopUp({ amount: '', requestId: crypto.randomUUID() });
              }}>
                <Plus className="mr-1 h-4 w-4" /> Manual top-up
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent>
          <DataTable
            columns={paymentColumns}
            items={paymentsQuery.data ?? []}
            total={paymentsQuery.data?.length ?? 0}
            limit={Math.max(paymentsQuery.data?.length ?? 0, 1)}
            offset={0}
            onPageChange={() => undefined}
            getRowKey={(payment) => payment.reference}
            isLoading={paymentsQuery.isPending}
            error={paymentsQuery.error}
            onRetry={() => void paymentsQuery.refetch()}
            emptyTitle="No credit transactions"
            emptyDescription="Manual top-ups and paid credit purchases appear here."
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Projects</CardTitle>
          <CardDescription>Projects owned by this user.</CardDescription>
        </CardHeader>
        <CardContent>
          <DataTable
            columns={projectColumns}
            items={projectsQuery.data?.items ?? []}
            total={projectsQuery.data?.total ?? 0}
            limit={PAGE_SIZE}
            offset={projectOffset}
            onPageChange={setProjectOffset}
            getRowKey={(project) => project.id}
            isLoading={projectsQuery.isPending}
            error={projectsQuery.error}
            onRetry={() => void projectsQuery.refetch()}
            emptyTitle="No projects"
            emptyDescription="This user has not created a project."
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Sessions</CardTitle>
          <CardDescription>Each session shows its own estimated cost. Open a chat to read it.</CardDescription>
        </CardHeader>
        <CardContent>
          <DataTable
            columns={sessionColumns}
            items={sessionsQuery.data?.items ?? []}
            total={sessionsQuery.data?.total ?? 0}
            limit={PAGE_SIZE}
            offset={sessionOffset}
            onPageChange={setSessionOffset}
            getRowKey={(session) => session.id}
            isLoading={sessionsQuery.isPending}
            error={sessionsQuery.error}
            onRetry={() => void sessionsQuery.refetch()}
            onRowClick={(session) => navigate(`/admin/users/${userId}/sessions/${session.id}`)}
            emptyTitle="No sessions"
            emptyDescription="This user has not started a session."
          />
        </CardContent>
      </Card>

      <Dialog open={topUp !== null} onOpenChange={(open) => {
        if (!open && !manualPayment.isPending) setTopUp(null);
      }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Manual top-up</DialogTitle>
            <DialogDescription>
              Credit {user.display_name} (@{user.username}) immediately. The monthly budget stays unchanged.
            </DialogDescription>
          </DialogHeader>
          <form className="space-y-4" onSubmit={(event) => {
            event.preventDefault();
            if (canWrite && topUp && validAmount && !manualPayment.isPending) manualPayment.mutate(topUp);
          }}>
            <label htmlFor="manual-credit-usd" className="block space-y-1.5 text-sm">
              <span>Amount ({currency})</span>
              <Input id="manual-credit-usd" inputMode="decimal" placeholder="10.00" value={amount} required
                disabled={manualPayment.isPending}
                onChange={(event) => {
                  if (topUp) setTopUp({ ...topUp, amount: event.target.value });
                }} />
            </label>
            {amount && !validAmount && (
              <p className="text-sm text-destructive">Enter $1 to $100,000 with up to two decimal places.</p>
            )}
            {manualPayment.error && <p role="alert" className="text-sm text-destructive">{manualPayment.error.message}</p>}
            <DialogFooter>
              <Button type="button" variant="outline" disabled={manualPayment.isPending} onClick={() => setTopUp(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={!validAmount || manualPayment.isPending}>
                {manualPayment.isPending
                  ? 'Adding credit…'
                  : validAmount
                    ? currency === 'USD'
                      ? `Add $${Number(amount).toFixed(2)}`
                      : `Add ${Number(amount).toFixed(2)} ${currency}`
                    : 'Add credit'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={receiving !== null} onOpenChange={(open) => !open && setReceiving(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Confirm credit top-up</DialogTitle>
            <DialogDescription>
              User will top up {receiving?.amount} {receiving?.currency ?? currency}.
            </DialogDescription>
          </DialogHeader>
          {receivePayment.error ? (
            <p className="text-sm text-destructive">{receivePayment.error.message}</p>
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setReceiving(null)}>
              Cancel
            </Button>
            <Button
              disabled={!receiving || receivePayment.isPending}
              onClick={() => receiving && receivePayment.mutate(receiving.reference)}
            >
              Confirm received
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
