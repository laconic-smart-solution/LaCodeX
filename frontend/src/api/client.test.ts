import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  apiFetch,
  extractFieldErrors,
  getExplanatoryErrorMessage,
  setApiHandlers,
} from '@/api/client';
import { clearAccessToken, getAccessToken, setAccessToken } from '@/auth/tokenStorage';
import { server } from '@/test/msw/server';

describe('API client', () => {
  beforeEach(() => {
    clearAccessToken();
    setApiHandlers({ onUnauthorized: null, onGlobalError: null });
  });

  it('attaches Bearer token in dev mode and parses JSON responses', async () => {
    setAccessToken('test-dev-token', Math.floor(Date.now() / 1000) + 3600);
    let capturedAuth: string | null = null;

    server.use(
      http.get('/api/v1/users/me', ({ request }) => {
        capturedAuth = request.headers.get('authorization');
        return HttpResponse.json({ id: 'u-1', username: 'alice' });
      }),
    );

    const data = await apiFetch<{ id: string; username: string }>('/users/me');
    expect(data.username).toBe('alice');
    expect(capturedAuth).toBe('Bearer test-dev-token');
  });

  it('parses the standard error envelope and request_id', async () => {
    server.use(
      http.get('/api/v1/projects/missing', () =>
        HttpResponse.json(
          {
            error: {
              code: 'NOT_FOUND',
              message: 'Project not found',
              details: null,
              request_id: 'req-abc-123',
            },
          },
          { status: 404, headers: { 'X-Request-ID': 'req-abc-123' } },
        ),
      ),
    );

    await expect(apiFetch('/projects/missing')).rejects.toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
      message: 'Project not found',
      requestId: 'req-abc-123',
    });
  });

  it('triggers onUnauthorized on 401 UNAUTHENTICATED', async () => {
    const onUnauthorized = vi.fn();
    setApiHandlers({ onUnauthorized });

    server.use(
      http.get('/api/v1/users/me', () =>
        HttpResponse.json(
          {
            error: {
              code: 'UNAUTHENTICATED',
              message: 'Invalid token',
              details: null,
              request_id: 'req-401',
            },
          },
          { status: 401 },
        ),
      ),
    );

    await expect(apiFetch('/users/me')).rejects.toBeInstanceOf(ApiError);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it('renews an expired session and retries the request', async () => {
    const onUnauthorized = vi.fn();
    setApiHandlers({ onUnauthorized });
    setAccessToken('expired-token', Math.floor(Date.now() / 1000) - 5, 'refresh-1');
    const later = Math.floor(Date.now() / 1000) + 120;
    let seenAuth: string | null = null;

    server.use(
      http.post('/api/v1/auth/sso/refresh', async ({ request }) => {
        const body = (await request.json()) as { refresh_token: string };
        if (body.refresh_token !== 'refresh-1') return new HttpResponse(null, { status: 401 });
        return HttpResponse.json({
          otp_required: false,
          access_token: 'fresh-token',
          refresh_token: 'refresh-2',
          expires_at: later,
        });
      }),
      http.get('/api/v1/users/me', ({ request }) => {
        seenAuth = request.headers.get('authorization');
        if (seenAuth !== 'Bearer fresh-token') {
          return HttpResponse.json(
            { error: { code: 'UNAUTHENTICATED', message: 'Invalid token', details: null, request_id: 'req-401' } },
            { status: 401 },
          );
        }
        return HttpResponse.json({ id: 'u-1', username: 'alice' });
      }),
    );

    const data = await apiFetch<{ username: string }>('/users/me');
    expect(data.username).toBe('alice');
    expect(seenAuth).toBe('Bearer fresh-token');
    expect(getAccessToken()).toBe('fresh-token');
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it('extracts field errors from VALIDATION_FAILED details', () => {
    const err = new ApiError({
      status: 422,
      code: 'VALIDATION_FAILED',
      message: 'Validation failed',
      details: [
        { loc: ['body', 'name'], msg: 'Field required' },
        { loc: ['body', 'email'], msg: 'Invalid email' },
      ],
    });
    expect(extractFieldErrors(err)).toEqual({
      name: 'Field required',
      email: 'Invalid email',
    });
  });

  it('maps explanatory messages for budget, quota, rate limit, and busy errors', () => {
    const budget = new ApiError({ status: 429, code: 'BUDGET_EXCEEDED', message: '$50 limit hit' });
    const quota = new ApiError({ status: 429, code: 'QUOTA_EXCEEDED', message: 'Disk full' });
    const rate = new ApiError({ status: 429, code: 'RATE_LIMITED', message: '60/min' });
    const busy = new ApiError({ status: 503, code: 'RUNTIME_BUSY', message: 'Max runners' });

    expect(getExplanatoryErrorMessage(budget)).toContain('Monthly AI budget exceeded');
    expect(getExplanatoryErrorMessage(quota)).toContain('quota exceeded');
    expect(getExplanatoryErrorMessage(rate)).toContain('Rate limit reached');
    expect(getExplanatoryErrorMessage(busy)).toContain('Runtime is currently busy');
  });

  it('invokes onGlobalError for 503 service unavailable responses', async () => {
    const onGlobalError = vi.fn();
    setApiHandlers({ onGlobalError });

    server.use(
      http.post('/api/v1/sessions', () =>
        HttpResponse.json(
          {
            error: {
              code: 'GATEWAY_UNAVAILABLE',
              message: 'LiteLLM down',
              details: null,
              request_id: 'req-503',
            },
          },
          { status: 503 },
        ),
      ),
    );

    await expect(apiFetch('/sessions', { method: 'POST', body: {} })).rejects.toBeInstanceOf(
      ApiError,
    );
    expect(onGlobalError).toHaveBeenCalledWith(
      expect.objectContaining({ status: 503, code: 'GATEWAY_UNAVAILABLE', requestId: 'req-503' }),
    );
  });
});
