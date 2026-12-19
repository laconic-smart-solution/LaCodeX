import { AlertOctagon, Clock, ShieldAlert, ShieldCheck, ShieldX } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import type { PendingApproval } from '@/stores/sessionEvents';

export interface ApprovalDialogProps {
  approval: PendingApproval | null;
  submitting?: boolean;
  onDecide: (approvalId: string, decision: 'approve' | 'deny', message?: string) => void;
}

type QuestionOption = { label: string; description?: string };
type Question = { question: string; header?: string; options: QuestionOption[]; multiSelect?: boolean };

function summarizeInput(input: Record<string, unknown>): string {
  if (typeof input.command === 'string') return input.command;
  if (typeof input.file_path === 'string') return input.file_path;
  if (typeof input.path === 'string') return input.path;
  return JSON.stringify(input, null, 2);
}

function readQuestions(input: Record<string, unknown>): Question[] {
  if (!Array.isArray(input.questions)) return [];
  return input.questions.flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const row = item as Record<string, unknown>;
    if (typeof row.question !== 'string' || !Array.isArray(row.options)) return [];
    const options = row.options.flatMap((option) => {
      if (!option || typeof option !== 'object') return [];
      const choice = option as Record<string, unknown>;
      if (typeof choice.label !== 'string') return [];
      return [{ label: choice.label, description: typeof choice.description === 'string' ? choice.description : undefined }];
    });
    return [{
      question: row.question,
      header: typeof row.header === 'string' ? row.header : undefined,
      options,
      multiSelect: Boolean(row.multiSelect),
    }];
  });
}

function formatCountdown(expiresAt: string, nowMs: number): { label: string; expired: boolean } {
  const target = Date.parse(expiresAt);
  if (Number.isNaN(target)) return { label: '—', expired: false };
  const diffSec = Math.floor((target - nowMs) / 1000);
  if (diffSec <= 0) return { label: 'Expired', expired: true };
  if (diffSec > 86400 * 30) return { label: 'Active', expired: false };
  const m = Math.floor(diffSec / 60);
  const s = diffSec % 60;
  return { label: m > 0 ? `${m}m ${String(s).padStart(2, '0')}s` : `${s}s`, expired: false };
}

function ApprovalCard({
  approval,
  submitting,
  onDecide,
}: {
  approval: PendingApproval;
  submitting: boolean;
  onDecide: (approvalId: string, decision: 'approve' | 'deny', message?: string) => void;
}) {
  const [message, setMessage] = useState('');
  const [confirmHighRisk, setConfirmHighRisk] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const questions = useMemo(() => readQuestions(approval.tool_input), [approval.tool_input]);
  const [answers, setAnswers] = useState<Record<string, string[]>>({});

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const risk = (approval.risk_level || 'medium').toLowerCase();
  const isHighRisk = risk === 'high' || risk === 'critical';
  const countdown = formatCountdown(approval.expires_at, nowMs);
  const isQuestion = approval.tool_name === 'AskUserQuestion' && questions.length > 0;
  const answered = questions.every((question) => (answers[question.question] ?? []).length > 0);

  const toggle = (question: Question, label: string) => {
    setAnswers((current) => {
      const picked = current[question.question] ?? [];
      if (!question.multiSelect) return { ...current, [question.question]: [label] };
      const next = picked.includes(label) ? picked.filter((item) => item !== label) : [...picked, label];
      return { ...current, [question.question]: next };
    });
  };

  const handleApproveClick = () => {
    if (isQuestion) {
      if (!answered) return;
      const payload = Object.fromEntries(
        questions.map((question) => [question.question, (answers[question.question] ?? []).join(', ')]),
      );
      onDecide(approval.approval_id, 'approve', JSON.stringify(payload));
      return;
    }
    if (isHighRisk && !confirmHighRisk) {
      setConfirmHighRisk(true);
      return;
    }
    onDecide(approval.approval_id, 'approve', message.trim() || undefined);
  };

  return (
    <div
      className={cn(
        'rounded-xl border bg-card p-3 text-sm',
        isHighRisk ? 'border-destructive/60' : 'border-amber-500/40',
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-medium">
          {isHighRisk ? (
            <AlertOctagon className="h-4 w-4 text-destructive" />
          ) : (
            <ShieldAlert className="h-4 w-4 text-amber-500" />
          )}
          {isQuestion ? 'The assistant is asking' : 'Tool approval required'}
        </div>
        <div className="flex items-center gap-2">
          <StatusBadge status={risk.toUpperCase()} />
          <span
            aria-label="Time remaining"
            className={cn(
              'inline-flex items-center gap-1 rounded border px-2 py-0.5 font-mono text-xs',
              countdown.expired ? 'border-destructive text-destructive' : 'border-border text-muted-foreground',
            )}
          >
            <Clock className="h-3 w-3" />
            {countdown.label}
          </span>
        </div>
      </div>

      {isQuestion ? (
        <div className="mt-3 space-y-3">
          {questions.map((question) => (
            <div key={question.question} className="space-y-1.5">
              <p className="text-sm text-foreground">{question.question}</p>
              <div className="flex flex-col gap-1.5">
                {question.options.map((option) => {
                  const selected = (answers[question.question] ?? []).includes(option.label);
                  return (
                    <button
                      key={option.label}
                      type="button"
                      disabled={submitting}
                      onClick={() => toggle(question, option.label)}
                      className={cn(
                        'rounded-lg border px-3 py-2 text-left text-sm',
                        selected ? 'border-primary bg-primary/10' : 'border-border hover:bg-accent',
                      )}
                    >
                      <span className="font-medium">{option.label}</span>
                      {option.description ? (
                        <span className="mt-0.5 block text-xs text-muted-foreground">{option.description}</span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="mt-3 space-y-3">
          <p className="text-xs text-muted-foreground">
            The assistant wants to run <strong className="font-mono text-foreground">{approval.tool_name}</strong>.
          </p>
          {isHighRisk && (
            <div role="alert" className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive">
              High-risk action ({risk.toUpperCase()}): this operation may delete files, alter git
              history, or push changes externally. Approving requires an extra confirmation click.
            </div>
          )}
          {approval.reason && (
            <div className="text-xs">
              <span className="font-medium text-muted-foreground">Policy reason: </span>
              <span className="text-foreground">{approval.reason}</span>
            </div>
          )}
          <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-md border border-border bg-muted p-2 font-mono text-xs">
            {summarizeInput(approval.tool_input)}
          </pre>
          <Input
            aria-label="Optional message to agent"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Optional note…"
            disabled={submitting}
          />
        </div>
      )}

      <div className="mt-3 flex justify-end gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={submitting}
          onClick={() => onDecide(approval.approval_id, 'deny', message.trim() || undefined)}
        >
          <ShieldX className="h-4 w-4 text-destructive" />
          Deny
        </Button>
        <Button
          size="sm"
          variant={isHighRisk ? 'destructive' : 'default'}
          disabled={submitting || countdown.expired || (isQuestion && !answered)}
          onClick={handleApproveClick}
        >
          <ShieldCheck className="h-4 w-4" />
          {submitting
            ? 'Sending…'
            : isQuestion
              ? 'Send answer'
              : isHighRisk && !confirmHighRisk
                ? 'Approve high-risk action…'
                : isHighRisk && confirmHighRisk
                  ? 'Click again to confirm approve'
                  : 'Approve'}
        </Button>
      </div>
    </div>
  );
}

export function ApprovalDialog({ approval, submitting = false, onDecide }: ApprovalDialogProps) {
  if (!approval) return null;
  return <ApprovalCard key={approval.approval_id} approval={approval} submitting={submitting} onDecide={onDecide} />;
}
