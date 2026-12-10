import * as React from 'react';
import { cn } from '@/lib/utils';

export interface SelectNativeProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
}

export const SelectNative = React.forwardRef<HTMLSelectElement, SelectNativeProps>(
  ({ className, children, ...props }, ref) => (
    <select
      ref={ref}
      className={cn(
        'flex h-9 w-full rounded-lg border border-input bg-background/60 backdrop-blur-md px-3 py-1 text-sm text-foreground transition-[border-color,box-shadow] duration-200 focus-visible:outline-none focus-visible:border-[color-mix(in_srgb,var(--aurora-1)_70%,transparent)] focus-visible:shadow-[0_0_0_4px_color-mix(in_srgb,var(--aurora-1)_18%,transparent),0_0_24px_-6px_var(--aurora-1)] disabled:cursor-not-allowed disabled:opacity-50',
        className,
      )}
      {...props}
    >
      {children}
    </select>
  ),
);
SelectNative.displayName = 'SelectNative';
