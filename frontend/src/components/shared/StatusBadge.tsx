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
      {label}
    </Badge>
  );
}
