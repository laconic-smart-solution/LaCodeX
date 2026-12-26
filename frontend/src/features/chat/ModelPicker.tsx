import { Check, ChevronDown } from 'lucide-react';
import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/utils';
import { useSettingsStore } from '@/stores/settings';
import { modelLabel, MODELS } from './models';

export const PILL =
  'inline-flex h-7 min-w-0 items-center gap-1.5 rounded-lg px-2 text-xs text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-accent disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer';

export function ModelPicker({
  model,
  onPick,
  disabled,
  className,
}: {
  model: string;
  onPick: (model: string) => void;
  disabled?: boolean;
  className?: string;
}) {
  const { t } = useI18n();
  const choices = MODELS.includes(model) ? MODELS : [model, ...MODELS];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          aria-label={t('model.pick', { model: modelLabel(model) })}
          className={cn(PILL, className)}
        >
          <span className="truncate">{modelLabel(model)}</span>
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        {choices.map((choice) => (
          <DropdownMenuItem key={choice} onSelect={() => onPick(choice)}>
            <span className="flex-1">{modelLabel(choice)}</span>
            {choice === model && <Check className="h-4 w-4" aria-label={t('model.current')} />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The picker inside a chat: another model reads the whole chat again, so it asks first. */
export function ModelSwitcher({
  model,
  hasMessages,
  disabled,
  onSwitch,
}: {
  model: string;
  /** A chat without messages has nothing to read again. */
  hasMessages: boolean;
  disabled?: boolean;
  onSwitch: (model: string) => void;
}) {
  const { t } = useI18n();
  const askFirst = useSettingsStore((s) => s.confirmModelSwitch);
  const updateSettings = useSettingsStore((s) => s.update);
  const [wanted, setWanted] = useState(model);
  const [open, setOpen] = useState(false);
  const [dontAsk, setDontAsk] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);

  const pick = (next: string) => {
    if (next === model) return;
    if (!hasMessages || !askFirst) {
      onSwitch(next);
      return;
    }
    setWanted(next);
    setDontAsk(false);
    setOpen(true);
  };

  const confirm = () => {
    if (dontAsk) updateSettings({ confirmModelSwitch: false });
    setOpen(false);
    onSwitch(wanted);
  };

  return (
    <>
      <ModelPicker model={model} onPick={pick} disabled={disabled} />
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          hideClose
          className="max-w-[400px] gap-5 p-6"
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            cancelRef.current?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle className="text-base">{t('model.switchTitle')}</DialogTitle>
            <DialogDescription>{t('model.switchBody', { model: modelLabel(wanted) })}</DialogDescription>
          </DialogHeader>
          <label className="flex w-fit cursor-pointer items-center gap-2.5 text-sm">
            <span className="relative flex h-[18px] w-[18px]">
              <input
                type="checkbox"
                checked={dontAsk}
                onChange={(e) => setDontAsk(e.target.checked)}
                className="peer h-full w-full cursor-pointer appearance-none rounded-[5px] border border-muted-foreground/60 checked:border-primary checked:bg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
              <Check
                className="pointer-events-none absolute inset-0 m-auto hidden h-3 w-3 text-primary-foreground peer-checked:block"
                strokeWidth={3}
                aria-hidden="true"
              />
            </span>
            {t('model.dontAsk')}
          </label>
          <DialogFooter>
            <Button
              ref={cancelRef}
              type="button"
              variant="outline"
              className="focus:ring-2 focus:ring-ring"
              onClick={() => setOpen(false)}
            >
              {t('model.cancel')}
            </Button>
            <Button
              type="button"
              className="bg-foreground text-background hover:bg-foreground/90"
              onClick={confirm}
            >
              {t('model.switch')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
