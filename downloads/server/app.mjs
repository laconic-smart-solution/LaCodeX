// HTTP server: the upload and list API, installer downloads, and the built page.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createStore, TooLarge } from './store.mjs';
import { isBuildId, isCommit, isInstallerName, isVersion, sameToken } from './validate.mjs';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.json': 'application/json', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.map': 'application/json',
};

function send(res, status, body, headers = {}) {
  const data = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': typeof body === 'object' && !Buffer.isBuffer(body) ? 'application/json' : 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(data);
}

export function createApp({ token, dataDir, maxBytes, keepBuilds, webDir }) {
  if (typeof token !== 'string' || token.length < 32) throw new Error('UPLOAD_TOKEN must be at least 32 characters.');
  const store = createStore({ dataDir, maxBytes, keepBuilds });
  const web = webDir ? path.resolve(webDir) : null;

  async function upload(req, res, build, name) {
    const auth = /^Bearer (.+)$/.exec(req.headers.authorization ?? '');
    if (!auth || !(await sameToken(auth[1], token))) return send(res, 401, { error: 'Unauthorized' });
    if (!isBuildId(build) || !isInstallerName(name)) return send(res, 400, { error: 'Bad build number or file name' });
    const commit = req.headers['x-commit'];
    const version = req.headers['x-version'];
    if ((commit && !isCommit(commit)) || (version && !isVersion(version))) return send(res, 400, { error: 'Bad commit or version' });
    const length = Number(req.headers['content-length']);
    if (!Number.isFinite(length) || length <= 0) return send(res, 411, { error: 'Content-Length is required' });
    if (length > maxBytes) {
      req.resume();
      return send(res, 413, { error: 'File is too large' }, { Connection: 'close' });
    }
    try {
      const note = await store.save(build, name, req, { ...(commit ? { commit } : {}), ...(version ? { version } : {}) });
      await store.prune();
      return send(res, 201, { build: Number(build), name, size: note.size, sha256: note.sha256 });
    } catch (err) {
      if (err instanceof TooLarge) return send(res, 413, { error: 'File is too large' }, { Connection: 'close' });
      if (req.aborted || req.destroyed) return undefined;
      console.error('upload failed', err);
      return send(res, 500, { error: 'Upload failed' });
    }
  }

  async function download(req, res, build, name) {
    const found = await store.find(build, name);
    if (!found) return send(res, 404, { error: 'Not found' });
    let start = 0;
    let end = found.size - 1;
    let status = 200;
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
    if (range && (range[1] || range[2])) {
      if (range[1]) {
        start = Number(range[1]);
        if (range[2]) end = Math.min(end, Number(range[2]));
      } else {
        start = Math.max(0, found.size - Number(range[2]));
      }
      if (start > end || start >= found.size) {
        return send(res, 416, '', { 'Content-Range': `bytes */${found.size}` });
      }
      status = 206;
    }
    res.writeHead(status, {
      'Content-Type': 'application/octet-stream',
      'Content-Length': end - start + 1,
      'Content-Disposition': `attachment; filename="${name}"`,
      'Accept-Ranges': 'bytes',
      'X-Content-Type-Options': 'nosniff',
      ...(status === 206 ? { 'Content-Range': `bytes ${start}-${end}/${found.size}` } : {}),
    });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(found.file, { start, end }).on('error', () => res.destroy()).pipe(res);
    return undefined;
  }

  function page(req, res, pathname) {
    if (!web) return send(res, 404, { error: 'Not found' });
    const wanted = path.resolve(web, `.${decodeURIComponent(pathname)}`);
    let file = wanted.startsWith(web + path.sep) && fs.existsSync(wanted) && fs.statSync(wanted).isFile() ? wanted : null;
    const fallback = !file && !path.extname(pathname);
    if (fallback) file = path.join(web, 'index.html');
    if (!file || !fs.existsSync(file)) return send(res, 404, { error: 'Not found' });
    res.writeHead(200, {
      'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream',
      'Cache-Control': file.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
    return fs.createReadStream(file).pipe(res);
  }

  const server = http.createServer(async (req, res) => {
    try {
      const { pathname } = new URL(req.url, 'http://x');
      const parts = pathname.split('/').filter(Boolean);
      if (parts[0] !== 'api') return req.method === 'GET' || req.method === 'HEAD' ? page(req, res, pathname) : send(res, 405, { error: 'Method not allowed' });
      if (pathname === '/api/health') return send(res, 200, { ok: true });
      if (pathname === '/api/builds' && req.method === 'GET') return send(res, 200, { builds: await store.list() });
      if (parts[1] === 'builds' && parts.length === 4) {
        const [, , build, name] = parts;
        if (req.method === 'PUT') return await upload(req, res, build, name);
        if (req.method === 'GET' || req.method === 'HEAD') return await download(req, res, build, decodeURIComponent(name));
      }
      return send(res, 404, { error: 'Not found' });
    } catch (err) {
      console.error('request failed', err);
      return send(res, 500, { error: 'Server error' });
    }
  });
  server.requestTimeout = 0; // installers are large; the size limit bounds the upload, not a timer
  server.headersTimeout = 30_000;
  return { server, store };
}
