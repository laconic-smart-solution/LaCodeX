import { ensureFreshAccessToken, refreshSession } from '@/auth/refresh';
import { usesBearerToken } from '@/auth/tokenStorage';
import { apiRaw } from './desktopFetch';
import type { ErrorResponse } from './types';

export { apiRaw };

export const API_BASE = '/api/v1';
const DEFAULT_TIMEOUT_MS = 30_000;

export const SERVICE_UNAVAILABLE_CODES = new Set([
  'SERVICE_UNAVAILABLE',
  'RUNTIME_BUSY',
  'RUNTIME_ISOLATION_REQUIRED',
  'GATEWAY_UNAVAILABLE',
  'GATEWAY_NOT_CONFIGURED',
  'GATEWAY_ERROR',
  'GITHUB_NOT_CONFIGURED',
  'GITHUB_UNAVAILABLE',
  'GITHUB_ERROR',
  'GIT_TIMEOUT',
]);

export const TOAST_EXPLANATORY_CODES = new Set([
  'BUDGET_EXCEEDED',
  'QUOTA_EXCEEDED',
  'RATE_LIMITED',
  'RUNTIME_BUSY',
]);

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: unknown;
  readonly requestId: string | null;

  constructor(params: {
    status: number;
    code: string;
    message: string;
    details?: unknown;
    requestId?: string | null;
  }) {
    super(params.message);
    this.name = 'ApiError';
    this.status = params.status;
    this.code = params.code;
    this.details = params.details ?? null;
    this.requestId = params.requestId ?? null;
  }
}

export type ApiErrorListener = (error: ApiError) => void;

let onUnauthorizedListener: (() => void) | null = null;
let onGlobalErrorListener: ApiErrorListener | null = null;

export function setApiHandlers(handlers: {
  onUnauthorized?: (() => void) | null;
  onGlobalError?: ApiErrorListener | null;
}): void {
  if ('onUnauthorized' in handlers) {
    onUnauthorizedListener = handlers.onUnauthorized ?? null;
  }
  if ('onGlobalError' in handlers) {
    onGlobalErrorListener = handlers.onGlobalError ?? null;
  }
}

export function isApiError(err: unknown): err is ApiError {
  return err instanceof ApiError;
}

export function extractFieldErrors(err: unknown): Record<string, string> {
  if (!isApiError(err) || err.code !== 'VALIDATION_FAILED' || !err.details) {
    return {};
  }
  const map: Record<string, string> = {};
  if (Array.isArray(err.details)) {
    for (const item of err.details) {
      if (item && typeof item === 'object') {
        const record = item as Record<string, unknown>;
        const loc = Array.isArray(record.loc) ? record.loc : [];
        const field = String(loc[loc.length - 1] ?? record.field ?? 'form');
        const msg = String(record.msg ?? record.message ?? 'Invalid value');
        map[field] = msg;
      }
    }
  } else if (typeof err.details === 'object') {
    for (const [k, v] of Object.entries(err.details as Record<string, unknown>)) {
      map[k] = typeof v === 'string' ? v : JSON.stringify(v);
    }
  }
  return map;
}

export function getExplanatoryErrorMessage(err: ApiError): string {
  switch (err.code) {
    case 'BUDGET_EXCEEDED':
      return `Monthly AI budget exceeded: ${err.message}`;
    case 'QUOTA_EXCEEDED':
      return `Workspace storage or resource quota exceeded: ${err.message}`;
    case 'RATE_LIMITED':
      return `Rate limit reached. Please wait a moment and try again. (${err.message})`;
    case 'RUNTIME_BUSY':
      return `Runtime is currently busy. Please retry shortly. (${err.message})`;
    default:
      return err.message;
  }
}

export interface ApiFetchOptions extends Omit<RequestInit, 'body'> {
  body?: unknown;
  query?: Record<string, string | number | boolean | null | undefined>;
  timeoutMs?: number;
  skipAuth?: boolean;
  suppressGlobalError?: boolean;
  retriedAfterRefresh?: boolean;
}

export function buildApiUrl(
  path: string,
  query?: Record<string, string | number | boolean | null | undefined>,
): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  const base = `${API_BASE}${normalized}`;
  if (!query) return base;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') {
      params.set(key, String(value));
    }
  }
  const qs = params.toString();
  return qs ? `${base}?${qs}` : base;
}

export async function apiFetch<T>(path: string, options: ApiFetchOptions = {}): Promise<T> {
  const {
    body,
    query,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    skipAuth = false,
    suppressGlobalError = false,
    retriedAfterRefresh = false,
    headers: customHeaders,
    signal: externalSignal,
    ...rest
  } = options;

  const url = buildApiUrl(path, query);
  const headers = new Headers(customHeaders);
  headers.set('Accept', 'application/json');

  if (!skipAuth && usesBearerToken()) {
    const token = await ensureFreshAccessToken();
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }
  }

  let encodedBody: BodyInit | undefined;
  if (body instanceof FormData) {
    encodedBody = body;
  } else if (body !== undefined) {
    headers.set('Content-Type', 'application/json');
    encodedBody = JSON.stringify(body);
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  const onExternalAbort = () => controller.abort();
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

  let response: Response;
  try {
    response = await apiRaw(
      url,
      {
        ...rest,
        headers,
        body: encodedBody,
        signal: controller.signal,
      },
      timeoutMs,
    );
  } catch (err) {
    clearTimeout(timeoutId);
    externalSignal?.removeEventListener('abort', onExternalAbort);
    const isAbort = err instanceof DOMException && err.name === 'AbortError';
    const apiErr = new ApiError({
      status: 0,
      code: isAbort ? 'TIMEOUT' : 'NETWORK_ERROR',
      message: isAbort
        ? 'Request timed out after 30 seconds'
        : 'Unable to reach the server. Check your connection or backend status.',
    });
    if (!suppressGlobalError) onGlobalErrorListener?.(apiErr);
    throw apiErr;
  }

  clearTimeout(timeoutId);
  externalSignal?.removeEventListener('abort', onExternalAbort);

  const headerRequestId = response.headers.get('X-Request-ID');

  if (!response.ok) {
    let code = `HTTP_${response.status}`;
    let message = response.statusText || 'Request failed';
    let details: unknown = null;
    let requestId: string | null = headerRequestId;

    try {
      const parsed = (await response.json()) as Partial<ErrorResponse>;
      if (parsed?.error) {
        code = parsed.error.code || code;
        message = parsed.error.message || message;
        details = parsed.error.details ?? null;
        requestId = parsed.error.request_id ?? headerRequestId;
      }
    } catch {
      // Non-JSON error body
    }

    const apiErr = new ApiError({
      status: response.status,
      code,
      message,
      details,
      requestId,
    });

    if (apiErr.status === 401 || apiErr.code === 'UNAUTHENTICATED') {
      if (!skipAuth && !retriedAfterRefresh && (await refreshSession())) {
        return apiFetch<T>(path, { ...options, retriedAfterRefresh: true });
      }
      onUnauthorizedListener?.();
    } else if (!suppressGlobalError) {
      onGlobalErrorListener?.(apiErr);
    }

    throw apiErr;
  }

  if (response.status === 204) {
    return undefined as T;
  }

  const text = await response.text();
  if (!text) return undefined as T;
  return JSON.parse(text) as T;
}

/** Authenticated GET that returns the raw bytes and the response headers. */
export async function apiBlob(
  path: string,
  query?: Record<string, string | number | boolean | null | undefined>,
): Promise<{ blob: Blob; headers: Headers }> {
  const url = buildApiUrl(path, query);
  const headers = new Headers();
  if (usesBearerToken()) {
    const token = await ensureFreshAccessToken();
    if (token) headers.set('Authorization', `Bearer ${token}`);
  }

  let response = await apiRaw(url, { headers }, 600_000);
  if (response.status === 401 && usesBearerToken() && (await refreshSession())) {
    const retryHeaders = new Headers();
    const token = await ensureFreshAccessToken();
    if (token) retryHeaders.set('Authorization', `Bearer ${token}`);
    response = await apiRaw(url, { headers: retryHeaders }, 600_000);
  }
  if (!response.ok) {
    let code = `HTTP_${response.status}`;
    let message = 'Download failed';
    let requestId = response.headers.get('X-Request-ID');
    try {
      const parsed = (await response.json()) as Partial<ErrorResponse>;
      if (parsed?.error) {
        code = parsed.error.code || code;
        message = parsed.error.message || message;
        requestId = parsed.error.request_id ?? requestId;
      }
    } catch {
      // ignore
    }
    throw new ApiError({ status: response.status, code, message, requestId });
  }

  return { blob: await response.blob(), headers: response.headers };
}

export async function apiDownload(
  path: string,
  query?: Record<string, string | number | boolean | null | undefined>,
  fallbackFileName = 'download',
): Promise<void> {
  const { blob, headers: responseHeaders } = await apiBlob(path, query);
  const cd = responseHeaders.get('Content-Disposition') ?? '';
  const match = /filename\*?=(?:UTF-8''|")?([^";\r\n"]+)/i.exec(cd);
  const filename = match?.[1] ? decodeURIComponent(match[1]) : fallbackFileName;

  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objectUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(objectUrl);
}
