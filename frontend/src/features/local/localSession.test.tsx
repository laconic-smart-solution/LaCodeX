import { StrictMode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Link, MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '@/auth/AuthProvider';
import { clearAccessToken, setAccessToken } from '@/auth/tokenStorage';
import { DevicesSection } from '@/components/shared/DevicesSection';
import { ProfileDialog } from '@/components/shared/ProfileDialog';
import { AdminUsersPage } from '@/features/admin/AdminUsersPage';
import { LocalSessionPage } from '@/features/local/LocalSessionPage';
import { holdFirstPrompt, peekFirstPrompt, takeFirstPrompt } from '@/features/local/firstPrompt';
import { NewLocalSessionPage } from '@/features/local/NewLocalSessionPage';
import { useLocalSessionEvents } from '@/features/local/useLocalSessionEvents';
import type { DesktopBridge, DesktopLocalAgent, LocalSessionEventPayload } from '@/platform/desktop';
import { useSessionEventsStore } from '@/stores/sessionEvents';
import { server } from '@/test/msw/server';

function makeMe(eligibility: 'PENDING' | 'APPROVED' | 'DENIED') {
  return {
    id: 'user-dev-1',
    employee_id: 'E100',
    username: 'devuser',
    email: 'dev@example.com',
    display_name: 'Dev User',
    department: null,
    is_active: true,
    roles: ['DEVELOPER'],
    monthly_budget_usd: '50.00',
    claude_access_eligible: eligibility,
    claude_eligibility_note: null,
    last_login_at: null,
    created_at: '2026-12-10T00:00:00Z',
    updated_at: '2026-12-10T00:00:00Z',
    permissions: ['coding:use', 'local:sessions'],
  };
}

function makeMockDesktop(overrides?: Partial<DesktopLocalAgent>): DesktopBridge {
  const localAgent: DesktopLocalAgent = {
    checkRuntime: vi.fn().mockResolvedValue({
      ok: true,
      sdkFound: true,
      shellFound: true,
      platform: 'win32',
      issues: [],
    }),
    pickFolder: vi.fn().mockResolvedValue({ ok: true, folder: 'D:\\Projects\\demo-app' }),
    registerDevice: vi.fn().mockResolvedValue({
      ok: true,
      deviceId: 'dev-uuid-1',
      name: 'DEV-LAPTOP',
      platform: 'win32',
    }),
    deviceInfo: vi.fn().mockResolvedValue({
      deviceId: 'dev-uuid-1',
      name: 'DEV-LAPTOP',
      platform: 'win32',
    }),
    startSession: vi.fn().mockResolvedValue({ ok: true }),
    sendPrompt: vi.fn().mockResolvedValue({ ok: true }),
    decideApproval: vi.fn().mockResolvedValue({ ok: true }),
    setPermissionMode: vi.fn().mockResolvedValue({ ok: true, mode: 'default' }),
    interrupt: vi.fn().mockResolvedValue({ ok: true }),
    stop: vi.fn().mockResolvedValue({ ok: true }),
    listFiles: vi.fn().mockResolvedValue({
      root: { path: '', name: 'demo-app', type: 'directory', size: 0, children: [] },
      truncated: false,
      entries: 0,
    }),
    readFile: vi.fn().mockResolvedValue({
      path: 'README.md',
      content: '# Demo',
      size: 6,
      sensitive: false,
    }),
    gitChanges: vi.fn().mockResolvedValue({ isRepo: true, branch: 'main', files: [] }),
    gitDiff: vi.fn().mockResolvedValue({ diff: '', original: '', modified: '' }),
    onEvent: vi.fn().mockReturnValue(() => {}),
    onState: vi.fn().mockReturnValue(() => {}),
    ...overrides,
  };

  return {
    platform: 'win32',
    serverUrl: 'http://localhost:8000',
    savedToken: null,
    saveToken: vi.fn(),
    clearToken: vi.fn(),
    onOpenLink: vi.fn().mockReturnValue(() => {}),
    focusWindow: vi.fn(),
    localAgent,
  };
}

function LocalRoutes() {
  useLocalSessionEvents();
  return (
    <>
      <Link to="/other">Leave chat</Link>
      <Link to="/local/demo">Open chat</Link>
      <Routes>
        <Route path="/other" element={<div>Other page</div>} />
        <Route path="/local/:sessionId" element={<LocalSessionPage />} />
      </Routes>
    </>
  );
}

describe('Local Claude Code UI', () => {
  beforeEach(() => {
    clearAccessToken();
    setAccessToken('test-jwt', Math.floor(Date.now() / 1000) + 3600);
    delete window.laconicDesktop;
  });

  afterEach(() => {
    delete window.laconicDesktop;
    clearAccessToken();
  });

  it('keeps the final reply when the local turn finishes away from the chat before upload', async () => {
    const user = userEvent.setup();
    const listeners = new Set<(event: LocalSessionEventPayload) => void>();
    window.laconicDesktop = makeMockDesktop({
      onEvent: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    });
    const emit = (id: string, type: string, data: Record<string, unknown>) => {
      for (const listener of listeners) {
        listener({ session_id: 'demo', event_id: id, type, data, sequence: null, created_at: new Date().toISOString() });
      }
    };
    server.use(
      http.get('/api/v1/sessions/demo', () => HttpResponse.json({
        id: 'demo', status: 'RUNNING', location: 'local', local_folder: 'D:/demo', model: 'claude',
      })),
      http.get('/api/v1/sessions/demo/events', () => HttpResponse.json([
        { session_id: 'demo', event_id: 's1', type: 'session_status', data: { status: 'RUNNING' }, sequence: 1 },
        { session_id: 'demo', event_id: 's2', type: 'tool_call', data: { tool_use_id: 't', name: 'WebSearch' }, sequence: 2 },
      ])),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/local/demo']}>
          <LocalRoutes />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByText('WebSearch')).toBeInTheDocument();
    act(() => {
      emit('result', 'tool_result', { tool_use_id: 't', content: 'search results' });
      emit('text', 'text_delta', { text: 'Partial answer' });
    });
    expect(await screen.findByText('Partial answer')).toBeInTheDocument();
    await user.click(screen.getByText('Leave chat'));
    act(() => {
      emit('answer', 'assistant_message', { content: 'Here is the website.' });
      emit('usage', 'usage', { input_tokens: 10, output_tokens: 901, estimated_cost_usd: '0.116' });
      emit('done', 'session_completed', { is_error: false });
      emit('end', 'session_status', { status: 'COMPLETED' });
    });
    await user.click(screen.getByText('Open chat'));
    expect(await screen.findByText('Here is the website.')).toBeInTheDocument();
    expect(screen.queryByText('Partial answer')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Interrupt' })).not.toBeInTheDocument();
    expect(screen.getAllByText('COMPLETED')).toHaveLength(2);
    expect(useSessionEventsStore.getState().sessions.demo?.totalOutputTokens).toBe(901);
  });

  it('blocks local session creation with neutral compliance message when eligibility is PENDING', async () => {
    window.laconicDesktop = makeMockDesktop();
    server.use(http.get('/api/v1/users/me', () => HttpResponse.json(makeMe('PENDING'))));

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <AuthProvider>
          <MemoryRouter>
            <NewLocalSessionPage />
          </MemoryRouter>
        </AuthProvider>
      </QueryClientProvider>,
    );

    await waitFor(() =>
      expect(
        screen.getByText(/Claude access is not enabled for this account\/region/i),
      ).toBeInTheDocument(),
    );
    expect(screen.getByLabelText('Prompt message')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Send message' })).toBeDisabled();
  });

  it('creates a local session when APPROVED in desktop app and navigates to /local/:id', async () => {
    const user = userEvent.setup();
    window.laconicDesktop = makeMockDesktop();
    let capturedBody: Record<string, unknown> | null = null;

    server.use(
      http.get('/api/v1/users/me', () => HttpResponse.json(makeMe('APPROVED'))),
      http.post('/api/v1/sessions', async ({ request }) => {
        capturedBody = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(
          {
            id: 'sess-local-123',
            user_id: 'user-dev-1',
            workspace_id: 'ws-1',
            project_id: null,
            location: 'local',
            local_folder: capturedBody.local_folder,
            device_id: capturedBody.device_id,
            title: capturedBody.title,
            model: capturedBody.model,
            permission_mode: capturedBody.permission_mode,
            status: 'CREATED',
            turn_count: 0,
            total_input_tokens: 0,
            total_output_tokens: 0,
            estimated_cost_usd: '0.000000',
            created_at: '2026-12-11T10:00:00Z',
            updated_at: '2026-12-11T10:00:00Z',
            last_activity_at: null,
          },
          { status: 201 },
        );
      }),
    );

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <AuthProvider>
          <MemoryRouter initialEntries={['/']}>
            <Routes>
              <Route path="/" element={<NewLocalSessionPage />} />
              <Route path="/local/:sessionId" element={<div data-testid="local-page">Opened</div>} />
            </Routes>
          </MemoryRouter>
        </AuthProvider>
      </QueryClientProvider>,
    );

    const box = await screen.findByLabelText('Prompt message');
    await waitFor(() => expect(box).toBeEnabled());
    await user.click(screen.getByRole('button', { name: 'Folder: Choose a folder' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Choose a folder…' }));
    expect(await screen.findByRole('button', { name: 'Folder: demo-app' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Model: Sonnet 5.5' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Opus 5.5' }));
    await user.type(box, 'Fix the checkout tests{Enter}');

    await waitFor(() => expect(screen.getByTestId('local-page')).toBeInTheDocument());
    expect(capturedBody).toMatchObject({
      location: 'local',
      local_folder: 'D:\\Projects\\demo-app',
      device_id: 'dev-uuid-1',
      model: 'claude-opus-5-5',
      title: 'Fix the checkout tests',
    });
    // The chat page sends it once this computer is connected.
    expect(peekFirstPrompt('sess-local-123')?.content).toBe('Fix the checkout tests');
    takeFirstPrompt('sess-local-123');
  });

  it('sends the first message once, then switches the model after a yes', async () => {
    const user = userEvent.setup();
    const setModel = vi.fn().mockResolvedValue({ ok: true });
    window.laconicDesktop = makeMockDesktop({ setModel });
    const session = {
      id: 'first', status: 'CREATED', location: 'local', local_folder: 'D:/demo', model: 'claude-sonnet-5-5',
      permission_mode: 'default',
    };
    server.use(
      http.get('/api/v1/sessions/first', () => HttpResponse.json(session)),
      http.get('/api/v1/sessions/first/events', () => HttpResponse.json([
        { session_id: 'first', event_id: 'u1', type: 'user_message', data: { content: 'Earlier' }, sequence: 1 },
      ])),
      http.patch('/api/v1/sessions/first', async ({ request }) =>
        HttpResponse.json(Object.assign(session, await request.json()))),
    );
    holdFirstPrompt('first', { content: 'Fix the tests', items: [] });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <StrictMode>
        <QueryClientProvider client={client}>
          <MemoryRouter initialEntries={['/local/first']}>
            <LocalRoutes />
          </MemoryRouter>
        </QueryClientProvider>
      </StrictMode>,
    );
    const { sendPrompt } = window.laconicDesktop.localAgent!;
    await waitFor(() => expect(sendPrompt).toHaveBeenCalledWith('first', 'Fix the tests', undefined));
    expect(screen.getByLabelText('Prompt message')).toHaveValue('');

    await user.click(await screen.findByRole('button', { name: 'Model: Sonnet 5.5' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Opus 5.5' }));
    expect(setModel).not.toHaveBeenCalled();
    await user.click(await screen.findByRole('button', { name: 'Switch model' }));
    expect(await screen.findByRole('button', { name: 'Model: Opus 5.5' })).toBeInTheDocument();
    expect(setModel).toHaveBeenCalledExactlyOnceWith('first', 'claude-opus-5-5');
    expect(sendPrompt).toHaveBeenCalledTimes(1);
  });

  it('lists connected devices and revokes a device on confirmation', async () => {
    const user = userEvent.setup();
    let revoked = false;
    server.use(
      http.get('/api/v1/devices', () =>
        HttpResponse.json([
          {
            id: 'dev-1',
            user_id: 'user-dev-1',
            name: 'WORKSTATION-01',
            platform: 'win32',
            app_version: '0.2.0',
            last_seen_at: '2026-12-11T09:00:00Z',
            revoked_at: revoked ? '2026-12-11T10:00:00Z' : null,
            created_at: '2026-12-10T00:00:00Z',
          },
        ]),
      ),
      http.delete('/api/v1/devices/dev-1', () => {
        revoked = true;
        return new HttpResponse(null, { status: 204 });
      }),
    );

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <DevicesSection />
      </QueryClientProvider>,
    );

    expect(await screen.findByText('WORKSTATION-01')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /revoke workstation-01/i }));
    await user.click(screen.getByRole('button', { name: /^confirm$/i }));

    await waitFor(() => expect(revoked).toBe(true));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /revoke workstation-01/i })).not.toBeInTheDocument(),
    );
  });

  it('shows Approve button for pending users in AdminUsersPage and approves Claude access on click', async () => {
    const user = userEvent.setup();
    let approved = false;
    let patchBody: Record<string, unknown> | null = null;

    server.use(
      http.get('/api/v1/users/me', () =>
        HttpResponse.json({
          ...makeMe('APPROVED'),
          username: 'admin',
          roles: ['SUPER_ADMIN'],
          permissions: ['users:read', 'users:write', 'roles:assign', 'admin:dashboard'],
        }),
      ),
      http.get('/api/v1/departments', () => HttpResponse.json([])),
      http.get('/api/v1/users', () =>
        HttpResponse.json({
          items: [
            {
              id: 'u-pending-1',
              employee_id: 'bob',
              username: 'bob',
              email: 'bob@laconic.co.th',
              display_name: 'Bob Dev',
              department: null,
              is_active: true,
              roles: ['DEVELOPER'],
              monthly_budget_usd: null,
              claude_access_eligible: approved ? 'APPROVED' : 'PENDING',
              claude_eligibility_note: approved ? 'Approved by admin' : 'Self-registered',
              last_login_at: null,
              created_at: '2026-12-12T00:00:00Z',
              updated_at: '2026-12-12T00:00:00Z',
            },
          ],
          total: 1,
          limit: 25,
          offset: 0,
        }),
      ),
      http.patch('/api/v1/users/u-pending-1', async ({ request }) => {
        patchBody = (await request.json()) as Record<string, unknown>;
        approved = true;
        return HttpResponse.json({
          id: 'u-pending-1',
          employee_id: 'bob',
          username: 'bob',
          email: 'bob@laconic.co.th',
          display_name: 'Bob Dev',
          department: null,
          is_active: true,
          roles: ['DEVELOPER'],
          monthly_budget_usd: null,
          claude_access_eligible: 'APPROVED',
          claude_eligibility_note: 'Approved by admin',
          last_login_at: null,
          created_at: '2026-12-12T00:00:00Z',
          updated_at: '2026-12-12T00:00:00Z',
        });
      }),
    );

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <AuthProvider>
          <MemoryRouter>
            <AdminUsersPage />
          </MemoryRouter>
        </AuthProvider>
      </QueryClientProvider>,
    );

    const approveBtn = await screen.findByRole('button', { name: /approve bob/i });
    await user.click(approveBtn);

    await waitFor(() => expect(approved).toBe(true));
    expect(patchBody).toMatchObject({ claude_access_eligible: 'APPROVED' });
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /approve bob/i })).not.toBeInTheDocument(),
    );
  });

  it('saves a Claude key and shows a generated LCN key once', async () => {
    const user = userEvent.setup();
    let claudeBody: Record<string, unknown> | null = null;

    server.use(
      http.get('/api/v1/users/me', () =>
        HttpResponse.json({
          ...makeMe('APPROVED'),
          username: 'admin',
          roles: ['SUPER_ADMIN'],
          permissions: ['users:read', 'users:write', 'roles:assign', 'admin:dashboard'],
        }),
      ),
      http.get('/api/v1/departments', () => HttpResponse.json([])),
      http.get('/api/v1/users', () =>
        HttpResponse.json({
          items: [
            {
              id: 'u-pending-1',
              employee_id: 'bob',
              username: 'bob',
              email: 'bob@laconic.co.th',
              display_name: 'Bob Dev',
              department: null,
              is_active: true,
              roles: ['DEVELOPER'],
              monthly_budget_usd: null,
              claude_access_eligible: 'APPROVED',
              claude_eligibility_note: null,
              claude_key_hint: null,
              lcn_key_prefix: null,
              last_login_at: null,
              created_at: '2026-12-12T00:00:00Z',
              updated_at: '2026-12-12T00:00:00Z',
            },
          ],
          total: 1,
          limit: 25,
          offset: 0,
        }),
      ),
      http.put('/api/v1/users/u-pending-1/claude-key', async ({ request }) => {
        claudeBody = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ configured: true, hint: 'WXYZ' });
      }),
      http.post('/api/v1/users/u-pending-1/lcn-key', () =>
        HttpResponse.json({ api_key: 'lcn_secretvalue', prefix: 'lcn_secret' }),
      ),
    );

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <AuthProvider>
          <MemoryRouter>
            <AdminUsersPage />
          </MemoryRouter>
        </AuthProvider>
      </QueryClientProvider>,
    );

    await user.click(await screen.findByRole('button', { name: /set claude key for bob/i }));
    await user.type(screen.getByLabelText(/claude api key/i), 'sk-ant-test-key');
    await user.click(screen.getByRole('button', { name: /save key/i }));
    await waitFor(() => expect(claudeBody).toEqual({ api_key: 'sk-ant-test-key' }));
    expect(await screen.findByText('…WXYZ')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /close dialog/i }));

    await user.click(await screen.findByRole('button', { name: /generate lcn key for bob/i }));
    await user.click(screen.getByRole('button', { name: /^generate lcn key$/i }));
    expect(await screen.findByDisplayValue('lcn_secretvalue')).toBeInTheDocument();
  });

  it('does not ask for a Claude API key on the profile', async () => {
    server.use(
      http.get('/api/v1/users/me', () => HttpResponse.json(makeMe('APPROVED'))),
      http.get('/api/v1/devices', () => HttpResponse.json([])),
    );

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <AuthProvider>
          <ProfileDialog open onOpenChange={() => {}} />
        </AuthProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText(/your lcn api key, password, and account details/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/claude api key/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/claude api key/i)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /generate lcn key/i })).toBeInTheDocument();
  });

  it('shows a generated LCN key once in the profile', async () => {
    const user = userEvent.setup();
    server.use(
      http.get('/api/v1/users/me', () => HttpResponse.json(makeMe('APPROVED'))),
      http.get('/api/v1/devices', () => HttpResponse.json([])),
      http.post('/api/v1/users/me/lcn-key', () =>
        HttpResponse.json({ api_key: 'lcn_profilekey', prefix: 'lcn_profile' }),
      ),
    );

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <AuthProvider>
          <ProfileDialog open onOpenChange={() => {}} />
        </AuthProvider>
      </QueryClientProvider>,
    );

    await user.click(await screen.findByRole('button', { name: /generate lcn key/i }));
    expect(await screen.findByDisplayValue('lcn_profilekey')).toBeInTheDocument();
  });
});
