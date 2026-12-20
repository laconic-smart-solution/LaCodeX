import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { MemoryRouter, Route, Routes } from 'react-router';
import { beforeEach, describe, expect, it } from 'vitest';
import { AuthProvider, useAuth } from '@/auth/AuthProvider';
import { LoginPage } from '@/auth/LoginPage';
import { clearAccessToken, getAccessToken, setAccessToken } from '@/auth/tokenStorage';
import { server } from '@/test/msw/server';

function ProtectedProbe() {
  const { user, can, logout } = useAuth();
  return (
    <div>
      <div data-testid="username">{user?.username}</div>
      <div data-testid="can-code">{String(can('coding:use'))}</div>
      <div data-testid="can-admin">{String(can('admin:dashboard'))}</div>
      <button type="button" onClick={() => void logout()}>
        Sign out
      </button>
    </div>
  );
}

describe('Auth flow and token storage', () => {
  beforeEach(() => {
    clearAccessToken();
    localStorage.clear();
    sessionStorage.clear();
  });

  it('stores dev tokens in sessionStorage only (never localStorage) and respects expiry', () => {
    const future = Math.floor(Date.now() / 1000) + 600;
    setAccessToken('tok-123', future);
    expect(getAccessToken()).toBe('tok-123');
    expect(sessionStorage.getItem('laconic_dev_token')).toBe('tok-123');
    expect(localStorage.getItem('laconic_dev_token')).toBeNull();

    setAccessToken('tok-expired', Math.floor(Date.now() / 1000) - 10);
    expect(getAccessToken()).toBeNull();
  });

  it('keeps the refresh token after the access token expires', () => {
    setAccessToken('tok-expired', Math.floor(Date.now() / 1000) - 10, 'refresh-keep');
    expect(getAccessToken()).toBeNull();
    expect(sessionStorage.getItem('laconic_refresh_token')).toBe('refresh-keep');
  });

  it('logs in via dev-token, loads /users/me permissions, and logs out cleanly', async () => {
    const user = userEvent.setup();
    server.use(
      http.post('/api/v1/auth/dev-token', async ({ request }) => {
        const body = (await request.json()) as { username: string; password: string };
        if (body.password !== 'test-password') return new HttpResponse(null, { status: 401 });
        return HttpResponse.json({
          access_token: `token-for-${body.username}`,
          token_type: 'bearer',
          expires_at: Math.floor(Date.now() / 1000) + 3600,
        });
      }),
      http.get('/api/v1/users/me', () =>
        HttpResponse.json({
          id: 'user-alice',
          employee_id: 'E1',
          username: 'alice',
          email: 'alice@example.com',
          display_name: 'Alice Dev',
          department: null,
          is_active: true,
          roles: ['DEVELOPER'],
          monthly_budget_usd: '50.00',
          last_login_at: null,
          created_at: '2026-12-10T00:00:00Z',
          updated_at: '2026-12-10T00:00:00Z',
          permissions: ['coding:use'],
        }),
      ),
      http.post('/api/v1/auth/logout', () => HttpResponse.json({ message: 'ok' })),
    );

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <AuthProvider>
          <MemoryRouter initialEntries={['/login']}>
            <Routes>
              <Route path="/login" element={<LoginPage />} />
              <Route path="/" element={<ProtectedProbe />} />
            </Routes>
          </MemoryRouter>
        </AuthProvider>
      </QueryClientProvider>,
    );

    await user.type(screen.getByLabelText(/username/i), 'alice');
    await user.type(screen.getByLabelText(/password/i), 'test-password');
    await user.click(screen.getByRole('button', { name: /^sign in$/i }));

    await waitFor(() => expect(screen.getByTestId('username')).toHaveTextContent('alice'));
    expect(screen.getByTestId('can-code')).toHaveTextContent('true');
    expect(screen.getByTestId('can-admin')).toHaveTextContent('false');
    expect(getAccessToken()).toBe('token-for-alice');

    await user.click(screen.getByRole('button', { name: /sign out/i }));
    await waitFor(() => expect(getAccessToken()).toBeNull());
  });

  it('registers a developer without exposing any role field and awaits admin Claude approval', async () => {
    const user = userEvent.setup();
    let capturedBody: Record<string, unknown> | null = null;

    server.use(
      http.post('/api/v1/auth/register', async ({ request }) => {
        capturedBody = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(
          {
            access_token: 'token-for-jane',
            token_type: 'bearer',
            expires_at: Math.floor(Date.now() / 1000) + 3600,
          },
          { status: 201 },
        );
      }),
      http.get('/api/v1/users/me', () =>
        HttpResponse.json({
          id: 'user-jane',
          employee_id: 'jane',
          username: 'jane',
          email: 'jane@laconic.co.th',
          display_name: 'Jane Dev',
          department: null,
          is_active: true,
          roles: ['DEVELOPER'],
          monthly_budget_usd: null,
          claude_access_eligible: 'PENDING',
          claude_eligibility_note: 'Self-registered; awaiting admin approval',
          last_login_at: null,
          created_at: '2026-12-12T00:00:00Z',
          updated_at: '2026-12-12T00:00:00Z',
          permissions: ['coding:use', 'local:sessions'],
        }),
      ),
    );

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <AuthProvider>
          <MemoryRouter initialEntries={['/login']}>
            <Routes>
              <Route path="/login" element={<LoginPage />} />
              <Route path="/" element={<ProtectedProbe />} />
            </Routes>
          </MemoryRouter>
        </AuthProvider>
      </QueryClientProvider>,
    );

    await user.click(screen.getByRole('tab', { name: /^register$/i }));
    expect(screen.queryByLabelText(/role/i)).not.toBeInTheDocument();

    await user.type(screen.getByLabelText(/full name/i), 'Jane Dev');
    await user.type(screen.getByLabelText(/^username$/i), 'jane');
    await user.type(screen.getByLabelText(/^email$/i), 'jane@laconic.co.th');
    await user.type(screen.getByLabelText(/^password$/i), 'password1234');
    await user.type(screen.getByLabelText(/confirm password/i), 'password1234');

    await user.click(screen.getByRole('button', { name: /^register$/i }));

    await waitFor(() => expect(screen.getByTestId('username')).toHaveTextContent('jane'));
    expect(capturedBody).not.toHaveProperty('roles');
    expect(capturedBody).toMatchObject({
      username: 'jane',
      email: 'jane@laconic.co.th',
      display_name: 'Jane Dev',
    });
  });
});
