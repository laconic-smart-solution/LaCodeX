import { Languages } from 'lucide-react';
import { LOCALE_OPTIONS, useI18n } from '@/i18n';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';

export function LanguageMenu({ className, showLabel = false }: { className?: string; showLabel?: boolean }) {
  const { locale, setLocale, t } = useI18n();
  const current = LOCALE_OPTIONS.find((item) => item.id === locale)?.label ?? 'English';

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={t('language')}
        title={current}
        className={cn(
          'inline-flex items-center gap-1.5 rounded-md p-1.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer',
          className,
        )}
      >
        <Languages className="h-4 w-4" aria-hidden="true" />
        <span className={showLabel ? '' : 'sr-only'}>{current}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" side="top" className="w-40">
        {LOCALE_OPTIONS.map((item) => (
          <DropdownMenuItem
            key={item.id}
            onSelect={() => setLocale(item.id)}
            className={cn(item.id === locale && 'font-semibold text-foreground')}
          >
            {item.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
