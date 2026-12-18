import { useQuery } from '@tanstack/react-query';
import { Eye } from 'lucide-react';
import { useState } from 'react';
import { adminApi } from '@/api/endpoints';
import { useI18n } from '@/i18n';
import { queryKeys } from '@/api/queryKeys';
import type { AuditLogOut } from '@/api/types';
import { CopyId } from '@/components/shared/CopyId';
import { type ColumnDef, DataTable } from '@/components/shared/DataTable';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { formatDateTime } from '@/lib/utils';

const PAGE_SIZE = 50;

export function AdminAuditPage() {
  const { t } = useI18n();
  const [action, setAction] = useState('');
  const [actorId, setActorId] = useState('');
  const [resourceType, setResourceType] = useState('');
  const [since, setSince] = useState('');
  const [offset, setOffset] = useState(0);
  const [inspecting, setInspecting] = useState<AuditLogOut | null>(null);

  const params = {
    action: action.trim() || undefined,
    actorId: actorId.trim() || undefined,
    resourceType: resourceType.trim() || undefined,
    since: since ? new Date(since).toISOString() : undefined,
    limit: PAGE_SIZE,
    offset,
  };

  const query = useQuery({
    queryKey: queryKeys.adminAuditLogs(params),
    queryFn: () => adminApi.auditLogs(params),
  });

  const columns: ColumnDef<AuditLogOut>[] = [
    {
      key: 'time',
      header: 'Timestamp',
      cell: (a) => <span className="whitespace-nowrap text-xs">{formatDateTime(a.created_at)}</span>,
    },
    {
      key: 'action',
      header: 'Action',
      cell: (a) => <span className="font-mono text-xs font-medium">{a.action}</span>,
    },
    {
      key: 'actor',
      header: 'Actor',
      cell: (a) =>
        a.actor_id ? (
          <CopyId id={a.actor_id} />
        ) : (
          <span className="text-xs text-muted-foreground">{a.actor_type}</span>
        ),
    },
    {
      key: 'resource',
      header: 'Resource',
      cell: (a) => (
        <span className="font-mono text-xs text-muted-foreground">
          {a.resource_type ?? '—'}
          {a.resource_id ? `:${a.resource_id.slice(0, 16)}` : ''}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      cell: (a) => <StatusBadge status={a.status} />,
    },
    {
      key: 'request_id',
      header: 'Request ID',
      cell: (a) => <CopyId id={a.request_id} />,
    },
    {
      key: 'details',
      header: '',
      cell: (a) => (
        <Button size="xs" variant="ghost" onClick={() => setInspecting(a)}>
          <Eye className="h-3.5 w-3.5" />
          Details
        </Button>
      ),
    },
  ];

  return (
    <div className="mx-auto max-w-[1440px] space-y-6 p-6 lg:p-8">
      <div>
        <h1 className="font-display text-[28px] font-semibold tracking-tight">{t('admin.audit')}</h1>
        <p className="text-sm text-muted-foreground">
          Redacted security and activity trail across authentication, files, sessions, git, and
          administration.
        </p>
      </div>

      <div className="grid gap-2 sm:grid-cols-5">
        <Input
          aria-label="Filter by action"
          placeholder="Action (e.g. auth.login)"
          value={action}
          onChange={(e) => {
            setAction(e.target.value);
            setOffset(0);
          }}
        />
        <Input
          aria-label="Filter by actor UUID"
          placeholder="Actor ID (UUID)"
          value={actorId}
          onChange={(e) => {
            setActorId(e.target.value);
            setOffset(0);
          }}
        />
        <Input
          aria-label="Filter by resource type"
          placeholder="Resource (e.g. project)"
          value={resourceType}
          onChange={(e) => {
            setResourceType(e.target.value);
            setOffset(0);
          }}
        />
        <Input
          aria-label="Filter since date"
          type="datetime-local"
          value={since}
          onChange={(e) => {
            setSince(e.target.value);
            setOffset(0);
          }}
        />
        <Button
          variant="outline"
          onClick={() => {
            setAction('');
            setActorId('');
            setResourceType('');
            setSince('');
            setOffset(0);
          }}
        >
          Clear filters
        </Button>
      </div>

      <DataTable
        columns={columns}
        items={query.data?.items ?? []}
        total={query.data?.total ?? 0}
        limit={PAGE_SIZE}
        offset={offset}
        onPageChange={setOffset}
        getRowKey={(a) => a.id}
        isLoading={query.isPending}
        error={query.error}
        onRetry={() => void query.refetch()}
        onRowClick={setInspecting}
        emptyTitle="No audit events match"
      />

      <Dialog open={Boolean(inspecting)} onOpenChange={(o) => !o && setInspecting(null)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle className="font-mono">{inspecting?.action}</DialogTitle>
            <DialogDescription>
              {formatDateTime(inspecting?.created_at)} · IP: {inspecting?.ip_address ?? '—'}
            </DialogDescription>
          </DialogHeader>
          {inspecting && (
            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-2 rounded border border-border bg-muted/40 p-3">
                <div>
                  <span className="text-muted-foreground">Event ID: </span>
                  <CopyId id={inspecting.id} length={12} />
                </div>
                <div>
                  <span className="text-muted-foreground">Request ID: </span>
                  <CopyId id={inspecting.request_id} length={12} />
                </div>
                <div>
                  <span className="text-muted-foreground">Actor: </span>
                  {inspecting.actor_id ? (
                    <CopyId id={inspecting.actor_id} length={12} />
                  ) : (
                    inspecting.actor_type
                  )}
                </div>
                <div>
                  <span className="text-muted-foreground">Resource: </span>
                  <span className="font-mono">
                    {inspecting.resource_type ?? '—'}:{inspecting.resource_id ?? '—'}
                  </span>
                </div>
              </div>
              <div>
                <div className="mb-1 font-medium text-muted-foreground">Details JSON</div>
                <pre className="max-h-80 overflow-auto rounded border border-border bg-[#0d1117] p-3 font-mono text-xs text-slate-100">
                  {JSON.stringify(inspecting.details, null, 2)}
                </pre>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
