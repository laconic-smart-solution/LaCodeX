import {
  AlertOctagon,
  AlertTriangle,
  Bot,
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Coins,
  Info,
  ShieldCheck,
  ShieldX,
  User,
} from 'lucide-react';
import { useState } from 'react';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { Badge } from '@/components/ui/badge';
import {
  formatDurationMs,
  formatEstimatedUsd,
  formatNumber,
  formatShortDate,
} from '@/lib/utils';
import type {
  AssistantMessageData,
  ErrorEventData,
  PermissionRequestData,
  PermissionResolvedData,
  SessionCompletedData,
  SessionStatusData,
  SystemEventData,
  ThinkingData,
  UsageEventData,
  UserMessageData,
} from '@/realtime/types';
import { ApprovalDialog } from '@/features/approvals/ApprovalDialog';
import type { PendingApproval, TimelineItem } from '@/stores/sessionEvents';
import { MarkdownMessage } from './MarkdownMessage';
import { ToolCard } from './ToolCard';
import { SentAttachments } from './attachments';

function ThinkingBlock({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-lg border border-border bg-muted text-xs transition-colors duration-150 hover:border-input">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left text-muted-foreground hover:text-foreground cursor-pointer"
      >
        {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
        <Brain className="h-3.5 w-3.5 text-purple-400" />
        <span className="font-medium">Thinking</span>
      </button>
      {open && (
        <div className="border-t border-border/60 px-3 py-2 whitespace-pre-wrap font-mono text-[11px] text-muted-foreground">
          {text}
        </div>
      )}
    </div>
  );
}

export interface ChatEventItemProps {
  item: TimelineItem;
  onOpenFile?: (path: string) => void;
  /** Server project of the session, used to show image attachments. */
  projectId?: string;
  pendingApprovals?: Record<string, PendingApproval>;
  submittingApproval?: boolean;
  onDecideApproval?: (approvalId: string, decision: 'approve' | 'deny', message?: string) => void;
}

export function ChatEventItem({
  item,
  onOpenFile,
  projectId,
  pendingApprovals,
  submittingApproval,
  onDecideApproval,
}: ChatEventItemProps) {
  if (item.kind === 'tool') {
    return (
      <ToolCard
        tool={item}
        onOpenFile={onOpenFile}
        renderChildItem={(child) => <ChatEventItem item={child} onOpenFile={onOpenFile} />}
      />
    );
  }

  if (item.kind === 'streaming') {
    return (
      <div className="flex gap-2.5">
        <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-border bg-card text-primary">
          <Bot className="h-3.5 w-3.5" />
        </div>
        <div className="min-w-0 flex-1 rounded-xl rounded-tl-sm border border-primary/30 bg-card p-3">
          <MarkdownMessage content={item.text} />
          <span
            aria-label="Streaming response"
            className="mt-1 inline-block h-3.5 w-1.5 animate-blink bg-primary align-middle"
          />
        </div>
      </div>
    );
  }

  const { event } = item;

  switch (event.type) {
    case 'user_message': {
      const d = event.data as unknown as UserMessageData;
      return (
        <div className="flex justify-end gap-2.5">
          <div className="max-w-[88%] rounded-xl rounded-tr-sm bg-primary px-3.5 py-2.5 text-sm text-primary-foreground animate-fade-up">
            {d.attachments && <SentAttachments files={d.attachments} projectId={projectId} />}
            {d.content && <div className="whitespace-pre-wrap break-words">{d.content}</div>}
            <div className="mt-1 text-right text-[10px] opacity-75">
              {formatShortDate(event.created_at)}
            </div>
          </div>
          <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-border bg-secondary text-secondary-foreground">
            <User className="h-3.5 w-3.5" />
          </div>
        </div>
      );
    }

    case 'assistant_message': {
      const d = event.data as unknown as AssistantMessageData;
      return (
        <div className="flex gap-2.5">
          <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-border bg-card text-primary">
            <Bot className="h-3.5 w-3.5" />
          </div>
          <div className="min-w-0 flex-1 rounded-xl rounded-tl-sm border border-border bg-card p-3 animate-fade-up">
            <MarkdownMessage content={d.content ?? ''} />
            <div className="mt-1.5 flex items-center gap-2 text-[10px] text-muted-foreground">
              {d.model && <span className="font-mono">{d.model}</span>}
              <span>{formatShortDate(event.created_at)}</span>
            </div>
          </div>
        </div>
      );
    }

    case 'thinking': {
      const d = event.data as unknown as ThinkingData;
      return <ThinkingBlock text={d.text ?? ''} />;
    }

    case 'session_status': {
      const d = event.data as unknown as SessionStatusData;
      return (
        <div className="flex items-center justify-center gap-2 py-0.5 text-[11px] text-muted-foreground">
          <StatusBadge status={d.status} className="text-[10px]" />
          {d.resumed && <Badge variant="info">Resumed</Badge>}
          {d.reason && <span className="truncate">{d.reason}</span>}
        </div>
      );
    }

    case 'system': {
      const d = event.data as unknown as SystemEventData;
      if (d.subtype === 'budget_alert') {
        return (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-md border border-amber-500/50 bg-amber-500/15 px-3 py-2 text-xs text-amber-900 dark:text-amber-200"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <span className="font-semibold">Budget alert: </span>
              {d.message ?? `Crossed threshold ${String(d.threshold ?? '')}`}
            </div>
          </div>
        );
      }
      if (d.subtype === 'init') {
        return (
          <div className="flex flex-wrap items-center gap-1.5 rounded border border-border/60 bg-muted/30 px-2.5 py-1 text-[11px] text-muted-foreground">
            <Info className="h-3.5 w-3.5 shrink-0" />
            <span>Initialized</span>
            {d.model && <span className="font-mono text-foreground">{d.model}</span>}
            {d.permission_mode && <Badge variant="outline">{d.permission_mode}</Badge>}
            {Array.isArray(d.tools) && <span>· {d.tools.length} tools</span>}
          </div>
        );
      }
      return (
        <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <Info className="h-3 w-3" />
          <span>{d.message ?? `System: ${d.subtype}`}</span>
        </div>
      );
    }

    case 'permission_request': {
      const d = event.data as unknown as PermissionRequestData;
      const pending = pendingApprovals?.[d.approval_id];
      if (pending && onDecideApproval) {
        return (
          <ApprovalDialog
            approval={pending}
            submitting={submittingApproval}
            onDecide={onDecideApproval}
          />
        );
      }
      return (
        <div className="flex items-center justify-between gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-amber-500" />
            <span>
              Approval requested for <strong className="font-mono">{d.tool_name}</strong>
            </span>
          </div>
          <StatusBadge status={d.risk_level ?? 'medium'} />
        </div>
      );
    }

    case 'permission_resolved': {
      const d = event.data as unknown as PermissionResolvedData;
      const approved = String(d.status).toUpperCase() === 'APPROVED';
      return (
        <div className="flex items-center gap-2 px-1 text-[11px] text-muted-foreground">
          {approved ? (
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
          ) : (
            <ShieldX className="h-3.5 w-3.5 text-destructive" />
          )}
          <span>
            Approval <strong className="text-foreground">{d.status}</strong>
            {d.decided_by ? ` by ${d.decided_by}` : ''}
          </span>
        </div>
      );
    }

    case 'usage': {
      const d = event.data as unknown as UsageEventData;
      return (
        <div className="flex flex-wrap items-center gap-2 px-1 text-[11px] text-muted-foreground">
          <Coins className="h-3 w-3 text-amber-500" />
          <span>
            {formatNumber(d.input_tokens)} in / {formatNumber(d.output_tokens)} out
          </span>
          <span>·</span>
          <span className="font-medium text-foreground">
            {formatEstimatedUsd(d.estimated_cost_usd)} estimated
          </span>
        </div>
      );
    }

    case 'session_completed': {
      const d = event.data as unknown as SessionCompletedData;
      return (
        <div className="my-2 flex items-center gap-2 text-[11px] text-muted-foreground">
          <div className="h-px flex-1 bg-border" />
          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
          <span>
            Turn finished
            {d.duration_ms != null ? ` in ${formatDurationMs(d.duration_ms)}` : ''}
            {d.estimated_cost_usd != null
              ? ` · ${formatEstimatedUsd(d.estimated_cost_usd)} est.`
              : ''}
          </span>
          <div className="h-px flex-1 bg-border" />
        </div>
      );
    }

    case 'error': {
      const d = event.data as unknown as ErrorEventData;
      const isBudget = d.code === 'BUDGET_ALERT';
      return (
        <div
          role="alert"
          className={
            isBudget
              ? 'flex items-start gap-2 rounded-md border border-amber-500/50 bg-amber-500/15 p-3 text-xs text-amber-900 dark:text-amber-200'
              : 'flex items-start gap-2 rounded-md border border-destructive/50 bg-destructive/10 p-3 text-xs text-destructive'
          }
        >
          {isBudget ? (
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          ) : (
            <AlertOctagon className="mt-0.5 h-4 w-4 shrink-0" />
          )}
          <div className="min-w-0 space-y-0.5">
            <div className="font-semibold font-mono">{d.code || 'ERROR'}</div>
            <div className="break-words">{d.message}</div>
          </div>
        </div>
      );
    }

    default:
      return null;
  }
}
