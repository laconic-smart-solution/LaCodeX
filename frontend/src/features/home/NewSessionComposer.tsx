import { ArrowUp, Check, ChevronDown, Cloud, Laptop } from 'lucide-react';
import {
  type ClipboardEvent,
  type DragEventHandler,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useRef,
} from 'react';
import { useNavigate } from 'react-router';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Textarea } from '@/components/ui/textarea';
import { ModelPicker, PILL } from '@/features/chat/ModelPicker';
import { useI18n } from '@/i18n';
import { useUiStore } from '@/stores/ui';

/** Where the new session runs. Both start pages offer the same choice. */
export function LocationPicker({ location, draft }: { location: 'local' | 'cloud'; draft: string }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const setWorkspaceMode = useUiStore((s) => s.setWorkspaceMode);
  const choices = [
    { id: 'local' as const, label: t('start.local'), icon: Laptop, to: '/local' },
    { id: 'cloud' as const, label: t('nav.cloud'), icon: Cloud, to: '/' },
  ];
  const current = choices.find((choice) => choice.id === location)!;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className={PILL} aria-label={t('start.where', { place: current.label })}>
          <current.icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          {current.label}
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {choices.map((choice) => (
          <DropdownMenuItem
            key={choice.id}
            onSelect={() => {
              if (choice.id === location) return;
              setWorkspaceMode(choice.id);
              navigate(choice.to, { state: { draft } });
            }}
          >
            <choice.icon className="h-4 w-4" aria-hidden="true" />
            <span className="flex-1">{choice.label}</span>
            {choice.id === location && <Check className="h-4 w-4" aria-hidden="true" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The message box of a session that does not exist yet, with its choices underneath. */
export function NewSessionComposer({
  prompt,
  onPrompt,
  onSubmit,
  canSubmit,
  disabled,
  model,
  onModel,
  attachments,
  tools,
  choices,
  onPaste,
  dropProps,
}: {
  prompt: string;
  onPrompt: (value: string) => void;
  onSubmit: () => void;
  canSubmit: boolean;
  disabled?: boolean;
  model: string;
  onModel: (model: string) => void;
  /** Files waiting to be sent, shown above the text. */
  attachments?: ReactNode;
  /** Controls inside the box, next to the send button. */
  tools?: ReactNode;
  /** Folder or project, and where it runs. */
  choices: ReactNode;
  onPaste?: (event: ClipboardEvent) => void;
  dropProps?: { onDragOver: DragEventHandler; onDrop: DragEventHandler };
}) {
  const { t } = useI18n();
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => box.current?.focus(), []);
  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (canSubmit) onSubmit();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
    }
  };
  return (
    <form onSubmit={submit} className="w-full">
      <div
        {...dropProps}
        className="rounded-2xl border border-border bg-card p-3 shadow-[0_12px_40px_-24px_rgb(0_0_0/0.55)] transition-colors focus-within:border-ring"
      >
        {attachments}
        <Textarea
          aria-label="Prompt message"
          ref={box}
          rows={2}
          value={prompt}
          maxLength={100_000}
          disabled={disabled}
          onChange={(event) => onPrompt(event.target.value)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          placeholder={t('start.placeholder')}
          className="max-h-72 min-h-[56px] resize-none border-0 bg-transparent px-1 text-[15px] shadow-none focus-visible:shadow-none focus-visible:outline-none"
        />
        <div className="mt-1 flex items-center gap-2">
          {tools}
          <Button
            type="submit"
            size="icon"
            className="ml-auto h-8 w-8 rounded-full"
            aria-label="Send message"
            disabled={!canSubmit}
          >
            <ArrowUp className="h-4 w-4" />
          </Button>
        </div>
      </div>
      <div className="mt-2 flex items-center gap-1 px-1">
        {choices}
        <ModelPicker model={model} onPick={onModel} disabled={disabled} className="ml-auto" />
      </div>
    </form>
  );
}
