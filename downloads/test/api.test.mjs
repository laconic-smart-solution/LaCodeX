import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../server/app.mjs';
import { isBuildId, isCommit, isInstallerName, isVersion, platformOf, versionFromName } from '../server/validate.mjs';

const TOKEN = 'test-token-0123456789-0123456789-abcdef';
let dir;
let web;
let server;
let base;

const call = (method, url, { body, headers } = {}) =>
  new Promise((resolve, reject) => {
    const req = http.request(base + url, { method, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end(body);
  });
const put = (url, body, extra = {}) =>
  call('PUT', url, { body, headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Length': body.length, ...extra } });
const json = (r) => JSON.parse(r.body.toString());

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dl-'));
  web = path.join(dir, 'web');
  fs.mkdirSync(path.join(web, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(web, 'index.html'), '<h1>page</h1>');
  fs.writeFileSync(path.join(web, 'assets', 'a.js'), 'x');
  fs.writeFileSync(path.join(dir, 'secret.txt'), 'secret');
  ({ server } = createApp({ token: TOKEN, dataDir: path.join(dir, 'data'), maxBytes: 1000, keepBuilds: 2, webDir: web }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  server.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('names', () => {
  it('accepts only plain installer names', () => {
    assert.ok(isInstallerName('Laconic-AI-Workspace-0.3.0-win-x64.exe'));
    assert.ok(isInstallerName('App-1.0.0.AppImage'));
    for (const bad of ['../x.exe', 'a/b.exe', 'a\\b.exe', 'x.txt', '.exe', 'a..b.exe', '', 'x.exe.json', 'a b.exe']) {
      assert.equal(isInstallerName(bad), false, bad);
    }
    assert.ok(isBuildId('42') && !isBuildId('4a') && !isBuildId('-1') && !isBuildId('1234567890'));
    assert.ok(isCommit('abc1234') && !isCommit('xyz') && !isCommit('abc'));
    assert.ok(isVersion('0.3.0') && !isVersion('0.3') && !isVersion('1.0.0 x'));
    assert.equal(platformOf('A-win-x64.exe'), 'windows');
    assert.equal(platformOf('A.dmg'), 'macos');
    assert.equal(platformOf('A.AppImage'), 'linux');
    assert.equal(versionFromName('Laconic-AI-Workspace-0.3.0-win-x64.exe'), '0.3.0');
  });
});

describe('upload', () => {
  it('needs the right token', async () => {
    const body = Buffer.from('data');
    assert.equal((await call('PUT', '/api/builds/1/a.exe', { body, headers: { 'Content-Length': 4 } })).status, 401);
    const wrong = await call('PUT', '/api/builds/1/a.exe', { body, headers: { Authorization: 'Bearer nope', 'Content-Length': 4 } });
    assert.equal(wrong.status, 401);
    assert.equal(json(await call('GET', '/api/builds')).builds.length, 0);
  });

  it('refuses bad names and leaves nothing behind', async () => {
    const body = Buffer.from('data');
    for (const url of ['/api/builds/1/a.txt', '/api/builds/x/a.exe', '/api/builds/1/..%2Fsecret.exe', '/api/builds/1/%2e%2e%2f%2e%2e%2fx.exe']) {
      const r = await put(url, body);
      assert.ok(r.status === 400 || r.status === 404, `${url} -> ${r.status}`);
    }
    assert.equal((await put('/api/builds/1/a.exe', body, { 'X-Commit': 'not-hex' })).status, 400);
    assert.deepEqual(fs.readdirSync(path.join(dir, 'data', 'builds')), []);
  });

  it('stores a file, lists it and serves the same bytes', async () => {
    const body = Buffer.from('installer bytes '.repeat(20));
    const r = await put('/api/builds/7/Laconic-AI-Workspace-0.3.0-win-x64.exe', body, { 'X-Commit': 'abcdef1234', 'X-Version': '0.3.0' });
    assert.equal(r.status, 201);
    assert.equal(json(r).sha256, createHash('sha256').update(body).digest('hex'));
    const list = json(await call('GET', '/api/builds')).builds;
    assert.equal(list[0].build, 7);
    assert.equal(list[0].version, '0.3.0');
    assert.equal(list[0].commit, 'abcdef1234');
    assert.deepEqual(list[0].files.map((f) => [f.name, f.platform, f.size]), [['Laconic-AI-Workspace-0.3.0-win-x64.exe', 'windows', body.length]]);
    const got = await call('GET', '/api/builds/7/Laconic-AI-Workspace-0.3.0-win-x64.exe');
    assert.equal(got.status, 200);
    assert.match(got.headers['content-disposition'], /^attachment/);
    assert.ok(got.body.equals(body));
    const part = await call('GET', '/api/builds/7/Laconic-AI-Workspace-0.3.0-win-x64.exe', { headers: { Range: 'bytes=2-5' } });
    assert.equal(part.status, 206);
    assert.equal(part.body.toString(), body.subarray(2, 6).toString());
  });

  it('rejects an oversize body without keeping a file', async () => {
    const r = await put('/api/builds/8/big.exe', Buffer.alloc(1001));
    assert.equal(r.status, 413);
    assert.equal(fs.existsSync(path.join(dir, 'data', 'builds', '8')), false);
  });

  it('keeps nothing from an aborted upload', async () => {
    await new Promise((resolve) => {
      const req = http.request(base + '/api/builds/9/half.exe', { method: 'PUT', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Length': 500 } });
      req.on('error', () => {});
      req.write(Buffer.alloc(100));
      setTimeout(() => { req.destroy(); setTimeout(resolve, 200); }, 100);
    });
    const names = fs.existsSync(path.join(dir, 'data', 'builds', '9')) ? fs.readdirSync(path.join(dir, 'data', 'builds', '9')) : [];
    assert.deepEqual(names.filter((n) => !n.startsWith('.tmp-')), []);
    assert.deepEqual(names, [], 'temporary file is removed');
    assert.ok(!JSON.stringify(json(await call('GET', '/api/builds'))).includes('half.exe'));
  });

  it('takes three uploads of one build at the same moment', async () => {
    const files = ['a-1.0.0-win.exe', 'a-1.0.0-mac.dmg', 'a-1.0.0-linux.AppImage'];
    const results = await Promise.all(files.map((f) => put(`/api/builds/20/${f}`, Buffer.from(f), { 'X-Commit': 'abcdef1' })));
    assert.deepEqual(results.map((r) => r.status), [201, 201, 201]);
    const build = json(await call('GET', '/api/builds')).builds.find((b) => b.build === 20);
    assert.deepEqual(build.files.map((f) => f.platform).sort(), ['linux', 'macos', 'windows']);
  });

  it('keeps only the newest builds', async () => {
    await put('/api/builds/21/b-1.0.0.exe', Buffer.from('x'));
    await put('/api/builds/22/b-1.0.0.exe', Buffer.from('x'));
    assert.deepEqual(json(await call('GET', '/api/builds')).builds.map((b) => b.build), [22, 21]);
  });
});

describe('page', () => {
  it('serves the page and refuses paths outside it', async () => {
    assert.equal((await call('GET', '/')).body.toString(), '<h1>page</h1>');
    assert.equal((await call('GET', '/assets/a.js')).status, 200);
    assert.equal((await call('GET', '/..%2fsecret.txt')).status, 404);
    assert.equal((await call('GET', '/%2e%2e/secret.txt')).status, 404);
    assert.equal((await call('GET', '/missing.js')).status, 404);
    assert.equal((await call('GET', '/api/nothing')).status, 404);
    assert.equal(json(await call('GET', '/api/health')).ok, true);
  });
});

it('refuses to start with a short token', () => {
  assert.throws(() => createApp({ token: 'short', dataDir: dir, maxBytes: 1, keepBuilds: 1 }), /32/);
});
