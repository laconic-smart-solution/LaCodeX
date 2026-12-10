import { cva, type VariantProps } from 'class-variance-authority';
import * as React from 'react';
import { cn } from '@/lib/utils';

const badgeVariants = cva(
  'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium transition-colors',
  {
    variants: {
      variant: {
        default: 'border-primary/25 bg-primary/10 text-primary',
        secondary: 'border-transparent bg-secondary text-secondary-foreground',
        outline: 'border-border text-foreground',
        success:
          'border-emerald-400/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
        warning: 'border-amber-500/30 bg-amber-500/15 text-amber-800 dark:text-amber-300',
        danger: 'border-rose-400/35 bg-rose-500/12 text-rose-700 dark:text-rose-300',
        info: 'border-cyan-400/35 bg-cyan-500/12 text-cyan-700 dark:text-cyan-300',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}
