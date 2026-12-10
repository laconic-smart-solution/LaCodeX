import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import * as React from 'react';
import { cn } from '@/lib/utils';

const buttonVariants = cva(
  'relative inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg text-sm font-medium transition-[transform,background-color,box-shadow,border-color,color] duration-200 ease-out active:scale-[0.96] disabled:pointer-events-none disabled:opacity-50 cursor-pointer select-none',
  {
    variants: {
      variant: {
        default:
          'shine bg-aurora bg-[length:180%_100%] bg-left text-white shadow-[0_6px_24px_-8px_var(--aurora-1)] hover:bg-right hover:shadow-[0_10px_34px_-8px_var(--aurora-2)] hover:-translate-y-px',
        destructive:
          'shine bg-destructive text-destructive-foreground shadow-[0_6px_24px_-10px_var(--destructive)] hover:-translate-y-px hover:shadow-[0_10px_30px_-8px_var(--destructive)]',
        outline:
          'border border-border bg-card backdrop-blur-md hover:border-[color-mix(in_srgb,var(--aurora-1)_55%,transparent)] hover:bg-accent hover:text-accent-foreground hover:shadow-[0_0_22px_-8px_var(--aurora-1)]',
        secondary: 'bg-secondary text-secondary-foreground hover:bg-accent',
        ghost: 'hover:bg-accent hover:text-accent-foreground hover:shadow-[inset_0_0_0_1px_var(--border)]',
        link: 'text-primary underline-offset-4 hover:underline',
      },
      size: {
        default: 'h-9 px-4 py-2',
        sm: 'h-8 rounded-md px-3 text-xs',
        xs: 'h-7 rounded px-2 text-xs',
        lg: 'h-10 rounded-md px-6',
        icon: 'h-8 w-8',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, type = 'button', ...props }, ref) => {
    const Comp = asChild ? Slot : 'button';
    return (
      <Comp
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        type={asChild ? undefined : type}
        {...props}
      />
    );
  },
);
Button.displayName = 'Button';
