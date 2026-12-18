import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, RotateCcw, Sliders } from 'lucide-react';
import { useState } from 'react';
import { isApiError } from '@/api/client';
import { adminApi } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
import type { WorkspaceOut } from '@/api/types';
import { useAuth } from '@/auth/AuthProvider';
import { useI18n } from '@/i18n';
import { ConfirmDialog } from '@/components/shared/ConfirmDialog';
import { CopyId } from '@/components/shared/CopyId';
import { type ColumnDef, DataTable } from '@/components/shared/DataTable';
import { StatusBadge } from '@/components/shared/StatusBadge';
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
import { formatBytes, formatShortDate } from '@/lib/utils';
import { useUiStore } from '@/stores/ui';

const PAGE_SIZE = 25;

export function AdminWorkspacesPage() {
  const { t } = useI18n();
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const addToast = useUiStore((s) => s.addToast);

  const canManage = can('workspaces:manage');

  const [statusFilter, setStatusFilter] = useState('');
  const [offset, setOffset] = useState(0);

  // Edit limits
  const [limitsWs, setLimitsWs] = useState<WorkspaceOut | null>(null);
  const [storageMb, setStorageMb] = useState('');
  const [cpuLimit, setCpuLimit] = useState('');
  const [memoryMb, setMemoryMb] = useState('');

  // Restore flow
  const [restoreWs, setRestoreWs] = useState<WorkspaceOut | null>(null);
  const [restoreFileName, setRestoreFileName] = useState('');
  const [restoreConfirmOpen, setRestoreConfirmOpen] = useState(false);

  const params = { status: statusFilter || undefined, limit: PAGE_SIZE, offset };
  const query = useQuery({
    queryKey: queryKeys.adminWorkspaces(params),
    queryFn: () => adminApi.workspaces(params),
  });

  const updateLimitsMutation = useMutation({
    mutationFn: () => {
      if (!limitsWs) throw new Error('No workspace');
      return adminApi.updateWorkspaceLimits(limitsWs.id, {
        storage_quota_mb: storageMb ? Number(storageMb) : null,
        cpu_limit: cpuLimit || null,
        memory_limit_mb: memoryMb ? Number(memoryMb) : null,
      });
    },
    onSuccess: (updated) => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'workspaces'] });
      setLimitsWs(null);
      addToast({ title: 'Limits updated', description: updated.slug, variant: 'success' });
    },
    onError: (err) => {
      addToast({
        title: 'Failed to update limits',
        description: isApiError(err) ? err.message : 'Unexpected error',
        requestId: isApiError(err) ? err.requestId : null,
        variant: 'error',
      });
    },
  });

  const backupMutation = useMutation({
    mutationFn: (workspaceId: string) => adminApi.backupWorkspace(workspaceId),
    onSuccess: (b) => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'workspaces'] });
      addToast({
        title: 'Backup created',
        description: `${b.file_name} (${formatBytes(b.size_bytes)})`,
        variant: 'success',
      });
    },
    onError: (err) => {
      addToast({
        title: 'Backup failed',
        description: isApiError(err) ? err.message : 'Unexpected error',
        variant: 'error',
      });
    },
  });

  const restoreMutation = useMutation({
    mutationFn: () => {
      if (!restoreWs) throw new Error('No workspace');
      return adminApi.restoreWorkspace(restoreWs.id, restoreFileName.trim());
    },
    onSuccess: (res) => {
      setRestoreConfirmOpen(false);
      setRestoreWs(null);
      setRestoreFileName('');
      void queryClient.invalidateQueries({ queryKey: ['admin', 'workspaces'] });
      addToast({ title: 'Workspace restored', description: res.restored, variant: 'success' });
    },
    onError: (err) => {
      setRestoreConfirmOpen(false);
      addToast({
        title: 'Restore failed',
        description: isApiError(err) ? err.message : 'Unexpected error',
        requestId: isApiError(err) ? err.requestId : null,
        variant: 'error',
      });
    },
  });

  const openLimits = (ws: WorkspaceOut) => {
    setLimitsWs(ws);
    setStorageMb(String(ws.storage_quota_mb));
    setCpuLimit(String(ws.cpu_limit));
    setMemoryMb(String(ws.memory_limit_mb));
  };

  const columns: ColumnDef<WorkspaceOut>[] = [
    {
      key: 'slug',
      header: 'Workspace',
      cell: (w) => (
        <div>
          <div className="font-mono text-xs font-semibold">{w.slug}</div>
          <CopyId id={w.id} />
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      cell: (w) => <StatusBadge status={w.status} />,
    },
    {
      key: 'storage',
      header: 'Storage Used / Quota',
      cell: (w) => (
        <span className="font-mono text-xs">
          {formatBytes(w.storage_used_bytes)} / {w.storage_quota_mb} MB
        </span>
      ),
    },
    {
      key: 'limits',
      header: 'CPU / Memory',
      cell: (w) => (
        <span className="font-mono text-xs">
          {w.cpu_limit} cores · {w.memory_limit_mb} MB
        </span>
      ),
    },
    {
      key: 'last_backup',
      header: 'Last Backup',
      cell: (w) => <span className="text-xs text-muted-foreground">{formatShortDate(w.last_backup_at)}</span>,
    },
    ...(canManage
      ? [
          {
            key: 'actions',
            header: 'Actions',
            cell: (w: WorkspaceOut) => (
              <div className="flex items-center gap-1">
                <Button size="xs" variant="outline" onClick={() => openLimits(w)}>
                  <Sliders className="h-3 w-3" />
                  Limits
                </Button>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={backupMutation.isPending}
                  onClick={() => backupMutation.mutate(w.id)}
                >
                  <Archive className="h-3 w-3" />
                  Backup
                </Button>
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => {
                    setRestoreWs(w);
                    setRestoreFileName('');
                  }}
                >
                  <RotateCcw className="h-3 w-3" />
                  Restore
                </Button>
              </div>
            ),
          },
        ]
      : []),
  ];

  return (
    <div className="mx-auto max-w-[1440px] space-y-6 p-6 lg:p-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-[28px] font-semibold tracking-tight">{t('admin.workspaces')}</h1>
          <p className="text-sm text-muted-foreground">
            Inspect quotas, resource limits, and manage workspace backups.
          </p>
        </div>
        <SelectNative
          aria-label="Filter by workspace status"
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setOffset(0);
          }}
          className="w-44"
        >
          <option value="">All statuses</option>
          <option value="RUNNING">Running</option>
          <option value="STOPPED">Stopped</option>
          <option value="CREATED">Created</option>
        </SelectNative>
      </div>

      <DataTable
        columns={columns}
        items={query.data?.items ?? []}
        total={query.data?.total ?? 0}
        limit={PAGE_SIZE}
        offset={offset}
        onPageChange={setOffset}
        getRowKey={(w) => w.id}
        isLoading={query.isPending}
        error={query.error}
        onRetry={() => void query.refetch()}
      />

      {/* Edit limits dialog */}
      <Dialog open={Boolean(limitsWs)} onOpenChange={(o) => !o && setLimitsWs(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit limits: {limitsWs?.slug}</DialogTitle>
            <DialogDescription>Adjust storage quota, CPU cores, and memory limits.</DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              updateLimitsMutation.mutate();
            }}
            className="space-y-3"
          >
            <div className="space-y-1">
              <label htmlFor="ws-storage" className="text-xs font-medium">
                Storage quota (MB)
              </label>
              <Input
                id="ws-storage"
                type="number"
                min="1"
                value={storageMb}
                onChange={(e) => setStorageMb(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="ws-cpu" className="text-xs font-medium">
                CPU limit (cores)
              </label>
              <Input
                id="ws-cpu"
                type="number"
                step="0.5"
                min="0.5"
                value={cpuLimit}
                onChange={(e) => setCpuLimit(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="ws-mem" className="text-xs font-medium">
                Memory limit (MB)
              </label>
              <Input
                id="ws-mem"
                type="number"
                min="128"
                value={memoryMb}
                onChange={(e) => setMemoryMb(e.target.value)}
                required
              />
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setLimitsWs(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={updateLimitsMutation.isPending}>
                {updateLimitsMutation.isPending ? 'Saving…' : 'Save limits'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Restore input dialog */}
      <Dialog
        open={Boolean(restoreWs) && !restoreConfirmOpen}
        onOpenChange={(o) => !o && setRestoreWs(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Restore workspace: {restoreWs?.slug}</DialogTitle>
            <DialogDescription>
              Enter the exact backup zip file name to restore. Restoring overwrites existing
              workspace files.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <label htmlFor="restore-file" className="text-xs font-medium">
              Backup file name
            </label>
            <Input
              id="restore-file"
              value={restoreFileName}
              onChange={(e) => setRestoreFileName(e.target.value)}
              placeholder="e.g. dev-alice-20261210T090000.zip"
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRestoreWs(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={!restoreFileName.trim()}
              onClick={() => setRestoreConfirmOpen(true)}
            >
              Continue to confirmation…
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Strong confirmation for restore */}
      <ConfirmDialog
        open={restoreConfirmOpen}
        onOpenChange={setRestoreConfirmOpen}
        title={`Overwrite "${restoreWs?.slug ?? ''}" with backup?`}
        description={`Restoring "${restoreFileName}" will overwrite current files in workspace "${restoreWs?.slug ?? ''}". This action cannot be undone.`}
        confirmLabel="Restore & overwrite"
        destructive
        requireText={restoreWs?.slug}
        loading={restoreMutation.isPending}
        onConfirm={() => restoreMutation.mutate()}
      />
    </div>
  );
}
