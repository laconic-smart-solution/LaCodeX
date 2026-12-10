import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ApprovalDialog } from '@/features/approvals/ApprovalDialog';
import type { PendingApproval } from '@/stores/sessionEvents';

const baseApproval: PendingApproval = {
  approval_id: 'appr-1',
  session_id: 'sess-1',
  tool_name: 'Write',
  tool_input: { file_path: 'app.py' },
  risk_level: 'medium',
  reason: 'File writes require approval',
  expires_at: new Date(Date.now() + 90_000).toISOString(),
};

describe('ApprovalDialog', () => {
  it('approves a medium-risk tool in a single click with optional message', async () => {
    const user = userEvent.setup();
    const onDecide = vi.fn();
    render(<ApprovalDialog approval={baseApproval} onDecide={onDecide} />);

    expect(screen.getByText('Tool approval required')).toBeInTheDocument();
    expect(screen.getByText('app.py')).toBeInTheDocument();

    await user.type(screen.getByLabelText(/optional message/i), 'Looks good');
    await user.click(screen.getByRole('button', { name: /^approve$/i }));
    expect(onDecide).toHaveBeenCalledWith('appr-1', 'approve', 'Looks good');
  });

  it('requires an extra confirmation click for high-risk approvals', async () => {
    const user = userEvent.setup();
    const onDecide = vi.fn();
    const highRisk: PendingApproval = {
      ...baseApproval,
      approval_id: 'appr-high',
      tool_name: 'Bash',
      tool_input: { command: 'rm -rf dist/ && git push --force' },
      risk_level: 'high',
    };

    render(<ApprovalDialog approval={highRisk} onDecide={onDecide} />);
    expect(screen.getByRole('alert')).toHaveTextContent(/High-risk action/i);

    // First click arms confirmation
    await user.click(screen.getByRole('button', { name: /approve high-risk action/i }));
    expect(onDecide).not.toHaveBeenCalled();

    // Second click actually approves
    await user.click(screen.getByRole('button', { name: /click again to confirm approve/i }));
    expect(onDecide).toHaveBeenCalledWith('appr-high', 'approve', undefined);
  });

  it('supports denying immediately and disables approve when expired', async () => {
    const user = userEvent.setup();
    const onDecide = vi.fn();
    const expired: PendingApproval = {
      ...baseApproval,
      approval_id: 'appr-exp',
      expires_at: new Date(Date.now() - 5_000).toISOString(),
    };

    render(<ApprovalDialog approval={expired} onDecide={onDecide} />);
    expect(screen.getByText('Expired')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^approve$/i })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: /^deny$/i }));
    expect(onDecide).toHaveBeenCalledWith('appr-exp', 'deny', undefined);
  });
});
