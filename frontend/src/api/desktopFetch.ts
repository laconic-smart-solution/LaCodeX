import { getDesktop } from '@/platform/desktop';

/** Browser fetch, or the desktop app's own API call when the window is the desktop shell. */
export async function apiRaw(path: string, init: RequestInit = {}, timeoutMs = 30_000): Promise<Response> {
  const request = getDesktop()?.apiRequest;
  if (!request) return fetch(path, init);
  const target = path.startsWith('/') ? path : `/${path}`;
  const encoded = new Request(`https://laconic.invalid${target}`, init);
  const headers: Record<string, string> = {};
  encoded.headers.forEach((value, key) => {
    headers[key] = value;
  });
  const method = encoded.method.toUpperCase();
  const body = method === 'GET' || method === 'HEAD' ? undefined : await encoded.arrayBuffer();
  if (init.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  const pending = request({
    method,
    path: target,
    headers,
    body: body && body.byteLength > 0 ? body : undefined,
    timeoutMs,
  });
  const result = init.signal
    ? await Promise.race([
        pending,
        new Promise<never>((_, reject) => {
          init.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
        }),
      ])
    : await pending;
  const bytes = result.body instanceof Uint8Array ? result.body : new Uint8Array(result.body ?? []);
  return new Response(bytes.slice(), { status: result.status || 503, headers: result.headers ?? {} });
}
