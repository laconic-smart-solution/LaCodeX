import { Sparkles } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

export interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
}

export function EmptyState({ icon, title, description, action, className }: EmptyStateProps) {
  return (
    <div
      className={cn(
        'spotlight flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-muted px-6 py-10 text-center animate-fade-in',
        className,
      )}
    >
      <div className="relative mb-4 flex h-12 w-12 items-center justify-center animate-float" aria-hidden="true">
        <span className="absolute inset-0 rounded-2xl bg-aurora opacity-30 blur-lg" />
        <span className="relative flex h-12 w-12 items-center justify-center rounded-2xl border border-border bg-[color-mix(in_srgb,var(--background)_60%,transparent)] text-primary backdrop-blur-md">
          {icon ?? <Sparkles className="h-5 w-5" />}
        </span>
      </div>
      <h3 className="font-display text-base font-semibold text-foreground">{title}</h3>
      {description && <p className="mt-1 max-w-md text-xs text-muted-foreground">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
