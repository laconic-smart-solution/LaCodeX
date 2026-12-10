import { cva, type VariantProps } from 'class-variance-authority';
import * as React from 'react';
import { cn } from '@/lib/utils';

const badgeVariants = cva(
  'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium backdrop-blur-sm transition-colors',
  {
    variants: {
      variant: {
        default: 'border-primary/30 bg-primary/15 text-primary shadow-[0_0_14px_-6px_var(--primary)]',
        secondary: 'border-transparent bg-secondary text-secondary-foreground',
        outline: 'border-border text-foreground',
        success:
          'border-emerald-400/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 shadow-[0_0_14px_-6px_rgb(52_211_153)]',
        warning: 'border-amber-500/30 bg-amber-500/15 text-amber-800 dark:text-amber-300',
        danger: 'border-rose-400/35 bg-rose-500/12 text-rose-700 dark:text-rose-300 shadow-[0_0_14px_-6px_rgb(251_77_109)]',
        info: 'border-cyan-400/35 bg-cyan-500/12 text-cyan-700 dark:text-cyan-300 shadow-[0_0_14px_-6px_rgb(34_211_238)]',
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
