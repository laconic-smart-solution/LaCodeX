import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { MemoryRouter } from 'react-router';
import { expect, it, vi } from 'vitest';
import { AdminUsersPage } from '@/features/admin/AdminUsersPage';
import { server } from '@/test/msw/server';

vi.mock('@/auth/AuthProvider', () => ({ useAuth: () => ({ can: () => true }) }));

function renderUser(roles: string[]) {
  const user = {
    id: 'user-1', employee_id: 'E1', username: 'will', email: 'will@example.com', display_name: 'Will',
    department: null, is_active: true, roles, monthly_budget_usd: null, claude_access_eligible: 'APPROVED',
    claude_eligibility_note: null, last_login_at: null,
    created_at: '2026-12-12T00:00:00Z', updated_at: '2026-12-12T00:00:00Z',
  };
  const bodies: Record<string, unknown>[] = [];
  server.use(
    http.get('*/api/v1/users', () => HttpResponse.json({ items: [user], total: 1, limit: 25, offset: 0 })),
    http.get('*/api/v1/departments', () => HttpResponse.json([])),
    http.patch('*/api/v1/users/user-1', async ({ request }) => {
      bodies.push((await request.json()) as Record<string, unknown>);
      return HttpResponse.json(user);
    }),
  );
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <AdminUsersPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return bodies;
}

it('leaves the role out when only the budget changed, so an unknown role cannot block the save', async () => {
  const bodies = renderUser(['USER']);
  await userEvent.click(await screen.findByRole('button', { name: 'Edit will' }));
  await userEvent.type(screen.getByLabelText('Monthly budget USD (est.)'), '100');
  await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(bodies).toHaveLength(1));
  expect(bodies[0]!.monthly_budget_usd).toBe('100');
  expect(bodies[0]).not.toHaveProperty('roles');
});

it('sends the roles when they changed', async () => {
  const bodies = renderUser(['DEVELOPER']);
  await userEvent.click(await screen.findByRole('button', { name: 'Edit will' }));
  await userEvent.click(screen.getByRole('checkbox', { name: 'AUDITOR' }));
  await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(bodies).toHaveLength(1));
  expect(bodies[0]!.roles).toEqual(['DEVELOPER', 'AUDITOR']);
});
