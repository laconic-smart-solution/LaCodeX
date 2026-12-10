import { AlertTriangle, RefreshCw } from 'lucide-react';
import { isApiError } from '@/api/client';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { CopyId } from './CopyId';

export interface ErrorStateProps {
  error: unknown;
  title?: string;
  onRetry?: () => void;
  className?: string;
}

export function ErrorState({
  error,
  title = 'Something went wrong',
  onRetry,
  className,
}: ErrorStateProps) {
  const apiErr = isApiError(error) ? error : null;
  const message =
    apiErr?.message ?? (error instanceof Error ? error.message : 'An unexpected error occurred.');

  return (
    <div
      role="alert"
      className={cn(
        'flex flex-col items-center justify-center rounded-lg border border-destructive/30 bg-destructive/5 px-6 py-8 text-center',
        className,
      )}
    >
      <AlertTriangle className="mb-2 h-6 w-6 text-destructive" aria-hidden="true" />
      <h3 className="text-sm font-semibold text-foreground">{title}</h3>
      <p className="mt-1 max-w-lg text-xs text-muted-foreground">{message}</p>
      {apiErr && (
        <div className="mt-2 flex flex-wrap items-center justify-center gap-3 text-[11px] text-muted-foreground">
          <span className="font-mono">Code: {apiErr.code}</span>
          {apiErr.requestId && (
            <span className="inline-flex items-center gap-1">
              Request ID: <CopyId id={apiErr.requestId} length={12} />
            </span>
          )}
        </div>
      )}
      {onRetry && (
        <Button variant="outline" size="sm" onClick={onRetry} className="mt-4">
          <RefreshCw className="h-3.5 w-3.5" />
          Retry
        </Button>
      )}
    </div>
  );
}
