// app://laconic serves the bundled website and forwards /api to the chosen
// server, so the UI stays same-origin and no server-hosted page ever runs here.
import { net, protocol } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import { getServerUrl } from './store';
import { APP_HOST, APP_SCHEME, isApiPath, resolveWebFile, SETUP_PATH } from './urls';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
};

/** Must run before the app is ready. */
export function registerScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: APP_SCHEME,
      privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
    },
  ]);
}

function errorResponse(status: number, code: string, message: string): Response {
  return Response.json({ error: { code, message } }, { status });
}

async function proxy(request: Request, url: URL): Promise<Response> {
  const server = getServerUrl();
  if (!server) return errorResponse(503, 'SERVICE_UNAVAILABLE', 'No server address is set');

  const headers = new Headers(request.headers);
  for (const name of ['host', 'origin', 'referer', 'cookie']) headers.delete(name);

  try {
    const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
    const upstream = await net.fetch(`${server}${url.pathname}${url.search}`, {
      method: request.method,
      headers,
      ...(hasBody ? { body: request.body, duplex: 'half' } : {}),
      redirect: 'manual',
      credentials: 'omit',
      signal: request.signal,
      bypassCustomProtocolHandlers: true,
    } as RequestInit & { bypassCustomProtocolHandlers: boolean });

    const out = new Headers(upstream.headers);
    // The body is already decoded, and server data must never run as a page of this app.
    out.delete('content-encoding');
    out.delete('content-length');
    out.delete('set-cookie');
    out.set('x-content-type-options', 'nosniff');
    out.set('content-security-policy', "default-src 'none'; sandbox");
    const empty = [101, 204, 205, 304].includes(upstream.status);
    return new Response(empty ? null : upstream.body, { status: upstream.status, headers: out });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return errorResponse(499, 'CANCELLED', 'The request was cancelled.');
    }
    return errorResponse(503, 'SERVICE_UNAVAILABLE', `Cannot reach the server at ${server}`);
  }
}

async function serveFile(file: string): Promise<Response | null> {
  try {
    const data = await fs.readFile(file);
    return new Response(new Uint8Array(data), {
      headers: {
        'content-type': TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
        'x-content-type-options': 'nosniff',
      },
    });
  } catch {
    return null;
  }
}

export function handleScheme(webDir: string, staticDir: string): void {
  protocol.handle(APP_SCHEME, async (request) => {
    const url = new URL(request.url);
    if (url.host !== APP_HOST) return errorResponse(404, 'NOT_FOUND', 'Not found');
    if (isApiPath(url.pathname)) return proxy(request, url);

    if (url.pathname === SETUP_PATH) {
      return (await serveFile(path.join(staticDir, 'setup.html'))) as Response;
    }
    if (url.pathname === `${SETUP_PATH}.js`) {
      return (await serveFile(path.join(staticDir, 'setup.js'))) as Response;
    }

    const file = resolveWebFile(webDir, url.pathname);
    if (!file) return errorResponse(404, 'NOT_FOUND', 'Not found');
    // Client-side routes such as /projects/<id> have no file: serve the app.
    const found = await serveFile(file);
    if (found) return found;
    if (path.extname(url.pathname)) return errorResponse(404, 'NOT_FOUND', 'Not found');
    return (
      (await serveFile(path.join(webDir, 'index.html'))) ??
      errorResponse(500, 'WEB_NOT_BUILT', 'The web files are missing: run "npm run build:web"')
    );
  });
}
