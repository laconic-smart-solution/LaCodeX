import { Wifi, WifiOff } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui';

export function SocketStatusPill() {
  const sockets = useUiStore((s) => s.sockets);
  const entries = Object.entries(sockets);
  if (entries.length === 0) return null;

  const hasError = entries.some(([, st]) => st === 'error');
  const isReconnecting = entries.some(([, st]) => st === 'reconnecting' || st === 'connecting');
  const allConnected = entries.every(([, st]) => st === 'connected');

  const label = hasError
    ? 'Socket error'
    : isReconnecting
      ? 'Reconnecting…'
      : allConnected
        ? 'Live connected'
        : 'Disconnected';

  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium',
        hasError && 'border-red-500/40 bg-red-500/10 text-red-600 dark:text-red-400',
        isReconnecting && 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300',
        allConnected &&
          'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
        !hasError && !isReconnecting && !allConnected && 'border-border bg-muted text-muted-foreground',
      )}
    >
      {allConnected ? (
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
      ) : isReconnecting ? (
        <Wifi className="h-3 w-3" />
      ) : (
        <WifiOff className="h-3 w-3" />
      )}
      <span>{label}</span>
    </div>
  );
}
