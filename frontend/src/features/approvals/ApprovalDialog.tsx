import { AlertOctagon, Clock, ShieldAlert, ShieldCheck, ShieldX } from 'lucide-react';
import { useEffect, useState } from 'react';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import type { PendingApproval } from '@/stores/sessionEvents';

export interface ApprovalDialogProps {
  approval: PendingApproval | null;
  submitting?: boolean;
  onDecide: (approvalId: string, decision: 'approve' | 'deny', message?: string) => void;
}

function summarizeInput(input: Record<string, unknown>): string {
  if (typeof input.command === 'string') return input.command;
  if (typeof input.file_path === 'string') return input.file_path;
  if (typeof input.path === 'string') return input.path;
  return JSON.stringify(input, null, 2);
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

function ApprovalDialogBody({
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

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const risk = (approval.risk_level || 'medium').toLowerCase();
  const isHighRisk = risk === 'high' || risk === 'critical';
  const countdown = formatCountdown(approval.expires_at, nowMs);
  const targetPreview = summarizeInput(approval.tool_input);

  const handleApproveClick = () => {
    if (isHighRisk && !confirmHighRisk) {
      setConfirmHighRisk(true);
      return;
    }
    onDecide(approval.approval_id, 'approve', message.trim() || undefined);
  };

  return (
    <DialogContent
      hideClose
      onPointerDownOutside={(e) => e.preventDefault()}
      onEscapeKeyDown={(e) => e.preventDefault()}
      className={cn(
        'max-w-xl',
        isHighRisk && 'border-destructive/60 ring-2 ring-destructive/30',
      )}
    >
      <DialogHeader>
        <div className="flex items-center justify-between gap-2">
          <DialogTitle className="flex items-center gap-2">
            {isHighRisk ? (
              <AlertOctagon className="h-5 w-5 text-destructive" />
            ) : (
              <ShieldAlert className="h-5 w-5 text-amber-500" />
            )}
            Tool approval required
          </DialogTitle>
          <div className="flex items-center gap-2">
            <StatusBadge status={risk.toUpperCase()} />
            <span
              aria-label="Time remaining"
              className={cn(
                'inline-flex items-center gap-1 rounded border px-2 py-0.5 font-mono text-xs',
                countdown.expired
                  ? 'border-destructive text-destructive'
                  : 'border-border text-muted-foreground',
              )}
            >
              <Clock className="h-3 w-3" />
              {countdown.label}
            </span>
          </div>
        </div>
        <DialogDescription>
          Claude Code wants to run{' '}
          <strong className="font-mono text-foreground">{approval.tool_name}</strong>. Review the
          details carefully before deciding.
        </DialogDescription>
      </DialogHeader>

      <div className="space-y-3">
        {isHighRisk && (
          <div
            role="alert"
            className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive"
          >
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

        <div className="space-y-1">
          <div className="text-xs font-medium text-muted-foreground">Command / target input</div>
          <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all rounded-md border border-border bg-[#0d1117] p-3 font-mono text-xs text-slate-100">
            {targetPreview}
          </pre>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="approval-message" className="text-xs font-medium text-muted-foreground">
            Optional message to agent (e.g. reason for denial)
          </label>
          <Input
            id="approval-message"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Optional note…"
            disabled={submitting}
          />
        </div>
      </div>

      <DialogFooter className="gap-2 pt-2">
        <Button
          variant="outline"
          disabled={submitting}
          onClick={() => onDecide(approval.approval_id, 'deny', message.trim() || undefined)}
        >
          <ShieldX className="h-4 w-4 text-destructive" />
          Deny
        </Button>
        <Button
          variant={isHighRisk ? 'destructive' : 'default'}
          disabled={submitting || countdown.expired}
          onClick={handleApproveClick}
        >
          <ShieldCheck className="h-4 w-4" />
          {submitting
            ? 'Sending…'
            : isHighRisk && !confirmHighRisk
              ? 'Approve high-risk action…'
              : isHighRisk && confirmHighRisk
                ? 'Click again to confirm approve'
                : 'Approve'}
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}

export function ApprovalDialog({ approval, submitting = false, onDecide }: ApprovalDialogProps) {
  if (!approval) return null;
  return (
    <Dialog open onOpenChange={() => {}}>
      <ApprovalDialogBody
        key={approval.approval_id}
        approval={approval}
        submitting={submitting}
        onDecide={onDecide}
      />
    </Dialog>
  );
}
