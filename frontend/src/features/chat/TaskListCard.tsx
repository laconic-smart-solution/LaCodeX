import { Check, Circle, CircleDashed, LoaderCircle } from 'lucide-react';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/utils';
import type { TaskListItem, TaskStatus } from './taskList';

function StepIcon({ status, active }: { status: TaskStatus; active: boolean }) {
  if (status === 'completed') {
    return (
      <span className="flex h-4 w-4 items-center justify-center rounded-full bg-muted-foreground text-background">
        <Check className="h-3 w-3" strokeWidth={3} />
      </span>
    );
  }
  if (status === 'pending') return <CircleDashed className="h-4 w-4 text-muted-foreground" />;
  return active ? (
    <LoaderCircle className="h-4 w-4 animate-spin text-foreground motion-reduce:animate-none" />
  ) : (
    <Circle className="h-4 w-4 text-muted-foreground" />
  );
}

export function TaskListCard({ intro, steps, active }: Pick<TaskListItem, 'intro' | 'steps' | 'active'>) {
  const { t } = useI18n();
  const label: Record<TaskStatus, string> = {
    pending: t('tasks.pending'),
    in_progress: t('tasks.inProgress'),
    completed: t('tasks.completed'),
  };
  return (
    <section aria-label={t('tasks.label')} className="rounded-xl border border-border/80 px-4 py-3">
      {intro && <p className="mb-3 text-sm font-semibold text-foreground">{intro}</p>}
      <ol className="space-y-2.5">
        {steps.map((step, index) => (
          <li key={index} className="flex items-start gap-2.5 text-sm leading-5">
            <span className="mt-0.5 shrink-0" aria-hidden="true">
              <StepIcon status={step.status} active={active} />
            </span>
            <span
              className={cn(
                'min-w-0 break-words',
                step.status === 'in_progress' ? 'text-foreground' : 'text-muted-foreground',
              )}
            >
              {step.title}
              <span className="sr-only"> ({label[step.status]})</span>
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
