import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Laptop, ShieldOff } from 'lucide-react';
import { useState } from 'react';
import { isApiError } from '@/api/client';
import { devicesApi } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { formatRelativeTime } from '@/lib/utils';
import { useUiStore } from '@/stores/ui';

export function DevicesSection() {
  const queryClient = useQueryClient();
  const addToast = useUiStore((s) => s.addToast);
  const [confirmId, setConfirmId] = useState<string | null>(null);

  const devicesQuery = useQuery({
    queryKey: queryKeys.devices,
    queryFn: () => devicesApi.list(),
  });

  const revokeMutation = useMutation({
    mutationFn: (device: { id: string; name: string }) => devicesApi.revoke(device.id),
    onSuccess: (_res, device) => {
      setConfirmId(null);
      void queryClient.invalidateQueries({ queryKey: queryKeys.devices });
      addToast({
        title: 'Device revoked',
        description: `${device.name} can no longer access the Laconic LLM proxy.`,
        variant: 'default',
      });
    },
    onError: (err) => {
      addToast({
        title: 'Could not revoke device',
        description: isApiError(err) ? err.message : 'Unexpected error',
        requestId: isApiError(err) ? err.requestId : null,
        variant: 'error',
      });
    },
  });

  const devices = devicesQuery.data ?? [];

  return (
    <div className="space-y-2.5 border-t border-border pt-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-sm font-medium">
          <Laptop className="h-4 w-4 text-primary" />
          Connected devices
        </div>
        <span className="text-[11px] text-muted-foreground">
          {devices.filter((d) => !d.revoked_at).length} active
        </span>
      </div>
      <p className="text-xs text-muted-foreground">
        Desktop computers registered for &ldquo;On this computer&rdquo; local Claude Code sessions.
        Revoking a device immediately invalidates all of its active proxy tokens.
      </p>

      {devicesQuery.isPending ? (
        <p className="text-xs text-muted-foreground">Loading devices…</p>
      ) : devicesQuery.error ? (
        <p className="text-xs text-destructive">Could not load registered devices.</p>
      ) : devices.length === 0 ? (
        <p className="rounded-md border border-dashed border-border px-3 py-2 text-xs text-muted-foreground">
          No desktop devices registered yet.
        </p>
      ) : (
        <div className="divide-y divide-border rounded-md border border-border">
          {devices.map((d) => {
            const isRevoked = Boolean(d.revoked_at);
            const isConfirming = confirmId === d.id;
            return (
              <div key={d.id} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate font-medium text-foreground">{d.name}</span>
                    <Badge variant="outline" className="font-mono text-[10px]">
                      {d.platform}
                    </Badge>
                    {d.app_version && (
                      <span className="font-mono text-[10px] text-muted-foreground">
                        v{d.app_version}
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 text-[11px] text-muted-foreground">
                    {isRevoked
                      ? `Revoked ${formatRelativeTime(d.revoked_at)}`
                      : `Last seen ${formatRelativeTime(d.last_seen_at)}`}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <StatusBadge status={isRevoked ? 'DENIED' : 'ACTIVE'} />
                  {!isRevoked &&
                    (isConfirming ? (
                      <div className="flex items-center gap-1">
                        <Button
                          type="button"
                          size="xs"
                          variant="destructive"
                          disabled={revokeMutation.isPending}
                          onClick={() => revokeMutation.mutate({ id: d.id, name: d.name })}
                        >
                          Confirm
                        </Button>
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          onClick={() => setConfirmId(null)}
                        >
                          Cancel
                        </Button>
                      </div>
                    ) : (
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        aria-label={`Revoke ${d.name}`}
                        onClick={() => setConfirmId(d.id)}
                      >
                        <ShieldOff className="h-3 w-3" />
                        Revoke
                      </Button>
                    ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
