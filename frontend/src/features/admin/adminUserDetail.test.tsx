import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { MemoryRouter, Route, Routes } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminSessionChatPage } from '@/features/admin/AdminSessionChatPage';
import { AdminUserDetailPage } from '@/features/admin/AdminUserDetailPage';
import { server } from '@/test/msw/server';

const canWrite = vi.hoisted(() => vi.fn(() => true));
vi.mock('@/auth/AuthProvider', () => ({ useAuth: () => ({ can: canWrite }) }));

const user = {
  id: 'user-1',
  employee_id: 'E1',
  username: 'bob',
  email: 'bob@example.com',
  display_name: 'Bob Dev',
  department: null,
  is_active: true,
  roles: ['DEVELOPER'],
  monthly_budget_usd: null,
  claude_access_eligible: 'APPROVED',
  claude_eligibility_note: null,
  last_login_at: null,
  created_at: '2026-12-12T00:00:00Z',
  updated_at: '2026-12-12T00:00:00Z',
};

const project = {
  id: 'project-1',
  workspace_id: 'ws-1',
  owner_id: 'user-1',
  name: 'Owner Project',
  slug: 'owner-project',
  description: null,
  instructions: null,
  settings: {},
  created_at: '2026-12-12T00:00:00Z',
  updated_at: '2026-12-12T00:00:00Z',
  repository: null,
};

const session = {
  id: 'session-1',
  user_id: 'user-1',
  workspace_id: 'ws-1',
  project_id: 'project-1',
  location: 'server',
  local_folder: null,
  device_id: null,
  title: 'Owner chat',
  status: 'COMPLETED',
  model: 'claude-sonnet-5-5',
  permission_mode: 'default',
  last_sequence: 1,
  turn_count: 2,
  total_input_tokens: 10,
  total_output_tokens: 20,
  estimated_cost_usd: '0.1234',
  error_message: null,
  resumable: false,
  started_at: '2026-12-12T00:00:00Z',
  ended_at: '2026-12-12T00:10:00Z',
  last_activity_at: '2026-12-12T00:10:00Z',
  created_at: '2026-12-12T00:00:00Z',
  updated_at: '2026-12-12T00:10:00Z',
};

function renderAdmin(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/admin/users/:userId" element={<AdminUserDetailPage />} />
          <Route path="/admin/users/:userId/sessions/:sessionId" element={<AdminSessionChatPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('admin user detail', () => {
  beforeEach(() => { canWrite.mockReturnValue(true); });

  it('posts a manual credit and refreshes the receipt and balance', async () => {
    const actor = userEvent.setup();
    const payment = {
      reference: 'manual-abc', kind: 'manual_topup', label: 'Manual top-up',
      amount: '2.50', currency: 'USD', status: 'RECEIVED', timezone: 'UTC',
      created_at: '2026-12-24T03:18:52Z', received_by: 'admin-1',
    };
    const bodies: unknown[] = [];
    const empty = { items: [], total: 0, limit: 25, offset: 0 };
    server.use(
      http.get('/api/v1/admin/users/user-1', () => HttpResponse.json(user)),
      http.get('/api/v1/admin/users/user-1/projects', () => HttpResponse.json(empty)),
      http.get('/api/v1/admin/users/user-1/sessions', () => HttpResponse.json(empty)),
      http.get('/api/v1/admin/users/user-1/activity', () => HttpResponse.json({
        project_count: 0, session_count: 0, estimated_cost_usd: '0',
        credit_balance_usd: bodies.length ? '12.50' : '10.00',
      })),
      http.get('/api/v1/admin/users/user-1/payments', () => HttpResponse.json(bodies.length ? [payment] : [])),
      http.post('/api/v1/admin/users/user-1/manual-topups', async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json(payment);
      }),
    );
    renderAdmin('/admin/users/user-1');
    expect(await screen.findByText('$10.00')).toBeInTheDocument();
    await actor.click(screen.getByRole('button', { name: 'Manual top-up' }));
    const input = screen.getByLabelText('Amount (USD)');
    await actor.type(input, '2.501');
    expect(screen.getByRole('button', { name: 'Add credit' })).toBeDisabled();
    await actor.type(input, '{Backspace}');
    await actor.click(screen.getByRole('button', { name: 'Add $2.50' }));
    expect(await screen.findByText('$12.50')).toBeInTheDocument();
    expect(await screen.findByText('2026-12-24 03:18:52 UTC')).toBeInTheDocument();
    expect(bodies).toEqual([{ amount: '2.50', request_id: expect.stringMatching(/^[0-9a-f-]{36}$/) }]);
  });

  it('lists a user projects, sessions, and estimated session cost', async () => {
    canWrite.mockReturnValue(false);
    server.use(
      http.get('/api/v1/admin/users/user-1', () => HttpResponse.json(user)),
      http.get('/api/v1/admin/users/user-1/activity', () =>
        HttpResponse.json({
          project_count: 1,
          session_count: 1,
          estimated_cost_usd: '0.1234',
          cost_note: 'Estimated cost from each session. This is not an invoice.',
        }),
      ),
      http.get('/api/v1/admin/users/user-1/projects', () =>
        HttpResponse.json({ items: [project], total: 1, limit: 25, offset: 0 }),
      ),
      http.get('/api/v1/admin/users/user-1/sessions', () =>
        HttpResponse.json({ items: [session], total: 1, limit: 25, offset: 0 }),
      ),
      http.get('/api/v1/admin/users/user-1/payments', () => HttpResponse.json([])),
    );

    renderAdmin('/admin/users/user-1');

    expect(await screen.findByRole('heading', { name: 'Bob Dev' })).toBeInTheDocument();
    expect(screen.getByText('Owner Project')).toBeInTheDocument();
    expect(screen.getByText('Owner chat')).toBeInTheDocument();
    expect(screen.getAllByText(/\$0\.1234 est\./).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'View chat' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Billing & payments' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Manual top-up' })).not.toBeInTheDocument();
  });

  it('asks the admin to confirm a paid credit top-up', async () => {
    const actor = userEvent.setup();
    let received = false;
    server.use(
      http.get('/api/v1/admin/users/user-1', () => HttpResponse.json(user)),
      http.get('/api/v1/admin/users/user-1/activity', () =>
        HttpResponse.json({
          project_count: 0,
          session_count: 0,
          estimated_cost_usd: '0',
          cost_note: 'Estimated cost from each session. This is not an invoice.',
        }),
      ),
      http.get('/api/v1/admin/users/user-1/projects', () =>
        HttpResponse.json({ items: [], total: 0, limit: 25, offset: 0 }),
      ),
      http.get('/api/v1/admin/users/user-1/sessions', () =>
        HttpResponse.json({ items: [], total: 0, limit: 25, offset: 0 }),
      ),
      http.get('/api/v1/admin/users/user-1/payments', () =>
        HttpResponse.json(
          received
            ? [
                {
                  reference: 'lcx-paid',
                  kind: 'credit',
                  label: 'Top up credit, 25.50 USD',
                  amount: '25.50',
                  currency: 'USD',
                  status: 'RECEIVED',
                  paid_at: '2026-12-22T00:00:00Z',
                  received_at: '2026-12-22T01:00:00Z',
                  created_at: '2026-12-22T00:00:00Z',
                },
              ]
            : [
                {
                  reference: 'lcx-paid',
                  kind: 'credit',
                  label: 'Top up credit, 25.50 USD',
                  amount: '25.50',
                  currency: 'USD',
                  status: 'PAID',
                  paid_at: '2026-12-22T00:00:00Z',
                  received_at: null,
                  created_at: '2026-12-22T00:00:00Z',
                },
              ],
        ),
      ),
      http.post('/api/v1/admin/users/user-1/payments/lcx-paid/receive', () => {
        received = true;
        return HttpResponse.json({
          reference: 'lcx-paid',
          kind: 'credit',
          label: 'Top up credit, 25.50 USD',
          amount: '25.50',
          currency: 'USD',
          status: 'RECEIVED',
          paid_at: '2026-12-22T00:00:00Z',
          received_at: '2026-12-22T01:00:00Z',
          created_at: '2026-12-22T00:00:00Z',
        });
      }),
    );

    renderAdmin('/admin/users/user-1');

    expect(await screen.findByText('Top up credit, 25.50 USD')).toBeInTheDocument();
    await actor.click(screen.getByRole('button', { name: 'Received' }));
    expect(await screen.findByText('User will top up 25.50 USD.')).toBeInTheDocument();
    await actor.click(screen.getByRole('button', { name: 'Confirm received' }));
    expect(await screen.findByText('RECEIVED')).toBeInTheDocument();
  });

  it('shows stored chat history without approval actions', async () => {
    server.use(
      http.get('/api/v1/admin/users/user-1', () => HttpResponse.json(user)),
      http.get('/api/v1/admin/users/user-1/sessions/session-1', () => HttpResponse.json(session)),
      http.get('/api/v1/admin/users/user-1/sessions/session-1/events', () =>
        HttpResponse.json([
          {
            event_id: 'evt-1',
            session_id: 'session-1',
            sequence: 1,
            type: 'user_message',
            data: { content: 'Please review this change.' },
            created_at: '2026-12-12T00:01:00Z',
            ephemeral: false,
          },
        ]),
      ),
    );

    renderAdmin('/admin/users/user-1/sessions/session-1');

    expect(await screen.findByText('Please review this change.')).toBeInTheDocument();
    expect(screen.getByText(/Read-only chat/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /approve/i })).not.toBeInTheDocument();
  });
});
