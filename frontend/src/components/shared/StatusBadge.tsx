import { Badge, type BadgeProps } from '@/components/ui/badge';

const STATUS_VARIANT: Record<string, BadgeProps['variant']> = {
  RUNNING: 'success',
  ACTIVE: 'success',
  APPROVED: 'success',
  COMPLETED: 'info',
  CREATED: 'secondary',
  INITIALIZING: 'info',
  WAITING_FOR_APPROVAL: 'warning',
  PENDING: 'warning',
  STOPPED: 'secondary',
  INACTIVE: 'secondary',
  FAILED: 'danger',
  DENIED: 'danger',
  EXPIRED: 'danger',
  CANCELLED: 'secondary',
  ERROR: 'danger',
  LOW: 'info',
  MEDIUM: 'warning',
  HIGH: 'danger',
  CRITICAL: 'danger',
  ISOLATED: 'success',
  PROCESS: 'warning',
  NONE: 'danger',
};

const LIVE = new Set(['RUNNING', 'INITIALIZING', 'WAITING_FOR_APPROVAL', 'PENDING']);

export interface StatusBadgeProps {
  status: string;
  className?: string;
}

export function StatusBadge({ status, className }: StatusBadgeProps) {
  const key = status.toUpperCase();
  const variant = STATUS_VARIANT[key] ?? 'secondary';
  const label = status.replace(/_/g, ' ');
  return (
    <Badge variant={variant} className={className}>
      {LIVE.has(key) && (
        <span className="relative flex h-1.5 w-1.5" aria-hidden="true">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-current opacity-60" />
          <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-current" />
        </span>
      )}
      {label}
    </Badge>
  );
}
