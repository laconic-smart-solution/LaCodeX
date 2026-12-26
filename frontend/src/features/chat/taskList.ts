import type { MergedToolItem, TimelineItem } from '@/stores/sessionEvents';

/** The tool Claude calls to keep its task list current (backend/app/claude/task_list.py). */
export const TASK_LIST_TOOL = 'mcp__vai_tasks__update_plan';

export type TaskStatus = 'pending' | 'in_progress' | 'completed';

export interface TaskListItem {
  kind: 'tasks';
  key: string;
  intro: string;
  steps: { title: string; status: TaskStatus }[];
  /** False once the turn ended, so an unfinished step stops spinning. */
  active: boolean;
}

const WORKING = new Set(['CREATED', 'INITIALIZING', 'RUNNING', 'WAITING_FOR_APPROVAL']);

export function isTaskListTool(item: TimelineItem): item is MergedToolItem {
  return item.kind === 'tool' && item.name === TASK_LIST_TOOL;
}

function readSteps(input: Record<string, unknown>): TaskListItem['steps'] {
  if (!Array.isArray(input.steps)) return [];
  return input.steps.flatMap((raw: unknown) => {
    const step = (raw ?? {}) as Record<string, unknown>;
    const title = typeof step.title === 'string' ? step.title.trim() : '';
    if (!title) return [];
    const status = step.status === 'completed' || step.status === 'in_progress' ? step.status : 'pending';
    return [{ title, status } as const];
  });
}

function endsTurn(item: TimelineItem): boolean {
  if (item.kind !== 'event') return false;
  if (item.event.type === 'session_completed') return true;
  return (
    item.event.type === 'session_status' &&
    !WORKING.has(String((item.event.data as { status?: string }).status ?? 'RUNNING'))
  );
}

/**
 * One card per turn instead of a row per call. While Claude works the card stays under the
 * latest message; afterwards it sits where the list first appeared, so the answer comes last.
 */
export function placeTaskLists<T extends { kind: string }>(items: (TimelineItem | T)[]): (TimelineItem | T | TaskListItem)[] {
  const out: (TimelineItem | T | TaskListItem)[] = [];
  let card: TaskListItem | null = null;
  let first = 0;

  const finishTurn = () => {
    if (card) out.splice(card.active ? out.length : first, 0, card);
    card = null;
  };

  for (const entry of items) {
    const item = entry as TimelineItem;
    if (item.kind === 'event' && item.event.type === 'user_message') {
      if (card) card.active = false;
      finishTurn();
    }
    if (isTaskListTool(item)) {
      const steps = readSteps(item.input);
      if (steps.length === 0) continue;
      const intro = typeof item.input.intro === 'string' ? item.input.intro.trim() : '';
      if (!card) {
        card = { kind: 'tasks', key: `tasks-${item.key}`, intro, steps, active: true };
        first = out.length;
      } else {
        card.steps = steps;
        card.intro = intro || card.intro;
      }
      continue;
    }
    if (card && endsTurn(item)) card.active = false;
    out.push(entry);
  }
  finishTurn();
  return out;
}
