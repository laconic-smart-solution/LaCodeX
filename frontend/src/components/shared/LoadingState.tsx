import { Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';

export function LoadingState({
  label = 'Loading…',
  className,
}: {
  label?: string;
  className?: string;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={cn('flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground', className)}
    >
      <span className="relative flex h-5 w-5 items-center justify-center" aria-hidden="true">
        <span className="absolute inset-0 rounded-full bg-aurora opacity-40 blur-md animate-pulse" />
        <Loader2 className="relative h-4 w-4 animate-spin text-primary" />
      </span>
      <span className="bg-[linear-gradient(90deg,var(--muted-foreground),var(--foreground),var(--muted-foreground))] bg-[length:200%_100%] bg-clip-text text-transparent animate-shimmer">
        {label}
      </span>
    </div>
  );
}
