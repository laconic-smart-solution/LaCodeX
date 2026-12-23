// Desktop API calls go out from the main process. The page only names an /api path.
import { net } from 'electron';
import { cleanApiPath } from './apiPath';
import { getServerUrl } from './store';

export { cleanApiPath };

const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
const HEADER = /^[A-Za-z0-9-]{1,64}$/;
const MAX_REQUEST = 64 * 1024 * 1024;
const MAX_RESPONSE = 512 * 1024 * 1024;

export interface ApiProxyRequest {
  method?: unknown;
  path?: unknown;
  headers?: unknown;
  body?: unknown;
  timeoutMs?: unknown;
}

export interface ApiProxyResponse {
  ok: boolean;
  status: number;
  headers: Record<string, string>;
  body: Uint8Array;
  error?: string;
}

function cleanHeaders(value: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!HEADER.test(key) || typeof raw !== 'string' || raw.length > 16000 || /[\r\n]/.test(raw)) continue;
    const name = key.toLowerCase();
    if (name === 'host' || name === 'origin' || name === 'referer' || name === 'cookie') continue;
    out[key] = raw;
  }
  return out;
}

function bodyBytes(value: unknown): Uint8Array | undefined {
  if (value == null) return undefined;
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  return undefined;
}

export async function proxyApiRequest(input: ApiProxyRequest): Promise<ApiProxyResponse> {
  const server = getServerUrl();
  const path = cleanApiPath(input.path);
  const method = typeof input.method === 'string' ? input.method.toUpperCase() : 'GET';
  if (!server) {
    return fail(503, 'SERVICE_UNAVAILABLE', 'No server address is set');
  }
  if (!path || !METHODS.has(method)) {
    return fail(400, 'BAD_REQUEST', 'Bad request');
  }
  const body = bodyBytes(input.body);
  if (input.body != null && !body) return fail(400, 'BAD_REQUEST', 'Bad request');
  if (body && body.byteLength > MAX_REQUEST) return fail(413, 'PAYLOAD_TOO_LARGE', 'The request is too large.');
  const timeoutMs =
    typeof input.timeoutMs === 'number' && input.timeoutMs >= 1000 && input.timeoutMs <= 600_000 ? input.timeoutMs : 30_000;

  try {
    const upstream = await net.fetch(`${server}${path}`, {
      method,
      headers: cleanHeaders(input.headers),
      body: method === 'GET' || method === 'HEAD' || !body ? undefined : body.slice(),
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    });
    const bytes = new Uint8Array(await upstream.arrayBuffer());
    if (bytes.byteLength > MAX_RESPONSE) return fail(502, 'BAD_GATEWAY', 'The server response is too large.');
    const headers: Record<string, string> = {};
    upstream.headers.forEach((value, key) => {
      const name = key.toLowerCase();
      if (name === 'set-cookie' || name === 'content-encoding' || name === 'content-length') return;
      headers[key] = value;
    });
    return { ok: upstream.ok, status: upstream.status, headers, body: bytes };
  } catch {
    return fail(503, 'SERVICE_UNAVAILABLE', `Cannot reach the server at ${server}`);
  }
}

function fail(status: number, code: string, message: string): ApiProxyResponse {
  const body = new TextEncoder().encode(JSON.stringify({ error: { code, message } }));
  return { ok: false, status, headers: { 'content-type': 'application/json' }, body, error: message };
}
