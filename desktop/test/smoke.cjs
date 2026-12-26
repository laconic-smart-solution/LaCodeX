// Starts the real app against a throwaway local server and checks the plumbing:
// setup screen, bundled UI, /api forwarding, sockets, sign-in kept across restarts.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { _electron } = require('playwright-core');

const appDir = path.join(__dirname, '..');
const seen = [];
const user = {
  id: 'u1', employee_id: 'E1', username: 'tester', display_name: 'Smoke Tester',
  email: 'tester@example.com', roles: ['DEVELOPER'], permissions: ['coding:use'],
  is_active: true, department: null,
  created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
};

const now = new Date().toISOString();
const project = {
  id: '0f8fad5b-d9cb-469f-a165-70867728950e', workspace_id: 'w1', owner_id: 'u1', name: 'Smoke Project',
  slug: 'smoke', description: null, instructions: null, settings: {}, created_at: now, updated_at: now,
};
const readme = { path: 'hello.py', name: 'hello.py', type: 'file', size: 20, modified_at: now };
const picture = { ...readme, path: 'logo.png', name: 'logo.png' };
const routes = {
  [`/api/v1/projects/${project.id}`]: project,
  '/api/v1/files/tree': { root: { path: '', name: '', type: 'directory', size: 0, modified_at: now, children: [readme, picture] }, truncated: false, entries: 2 },
  '/api/v1/files/content': { path: 'hello.py', content: 'print("from the server")\n', etag: 'e1', size: 25, encoding: 'utf-8' },
  '/api/v1/files/download': 'print("downloaded")\n',
};

function startServer() {
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, origin: req.headers.origin });
      const send = (status, data, type = 'application/json') => {
        res.writeHead(status, { 'content-type': type });
        res.end(typeof data === 'string' ? data : JSON.stringify(data));
      };
      if (req.url === '/api/v1/health/live') return send(200, { status: 'ok' });
      if (req.url === '/api/v1/auth/dev-token' || req.url === '/api/v1/auth/sso/login') {
        const input = JSON.parse(body);
        if (input.password !== 'smoke-test-only') {
          return send(401, { error: { code: 'UNAUTHENTICATED', message: 'Wrong username or password' } });
        }
        const expiresAt = Math.floor(Date.now() / 1000) + 3600;
        return send(200, {
          otp_required: false,
          access_token: 'smoke-token',
          token_type: 'bearer',
          expires_at: expiresAt,
        });
      }
      if (req.url === '/api/v1/evil') return send(200, '<script>window.pwned = 1</script>', 'text/html');
      if (req.url === '/api/v1/users/me') {
        return req.headers.authorization === 'Bearer smoke-token' ? send(200, user) : send(401, {});
      }
      const route = routes[req.url.split('?')[0]];
      if (typeof route === 'string') return send(200, route, 'application/octet-stream');
      if (route) return send(200, route);
      return send(200, { items: [], total: 0, limit: 50, offset: 0 });
    });
  });
  // Minimal WebSocket: accept, then close with 4401 like the real server without a token.
  server.on('upgrade', (req, socket) => {
    seen.push({ method: 'WS', url: req.url });
    const accept = crypto.createHash('sha1')
      .update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    socket.end(Buffer.from([0x88, 0x02, 0x11, 0x31]));
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

(async () => {
  const server = await startServer();
  const address = `http://127.0.0.1:${server.address().port}`;
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'laconic-smoke-'));
  const env = { ...process.env, LACONIC_USER_DATA: userData };
  delete env.LACONIC_SERVER_URL;
  const executablePath = process.env.LACONIC_APP_EXE;
  const launch = () => _electron.launch(
    executablePath ? { executablePath, env } : { args: [appDir], env });
  const step = (name) => console.log(`ok - ${name}`);
  let app;
  let share;
  try {
    app = await launch();
    let page = await app.firstWindow();
    await page.waitForURL('app://laconic/__setup');
    // CI screens are small; LACONIC_SMOKE_WIDTH reproduces that here.
    const width = Number(process.env.LACONIC_SMOKE_WIDTH);
    if (width) {
      await app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0].setSize(w, 700), width);
    }
    await page.fill('#server', 'http://192.0.2.1');
    await page.click('#submit');
    await page.getByText('This address is not encrypted.').waitFor();
    step('first start asks for the server and warns about unencrypted addresses');

    await page.fill('#server', address);
    await page.click('#submit');
    await page.waitForURL('app://laconic/login');
    step('bundled website loads and routes to sign-in');

    await page.fill('#login-username', 'tester');
    await page.fill('#login-password', 'wrong');
    await page.click('button[type=submit]');
    await page.getByText('Wrong username or password').first().waitFor();
    step('API errors come back through the app');

    const probe = await page.evaluate(async (base) => {
      const html = await fetch('/api/v1/evil');
      const code = await new Promise((resolve) => {
        const ws = new WebSocket(`${base.replace('http', 'ws')}/api/v1/agent/none`);
        ws.onclose = (event) => resolve(event.code);
      });
      return {
        policy: html.headers.get('content-security-policy'),
        node: typeof window.require + typeof window.process,
        code,
      };
    }, address);
    assert.equal(probe.policy, "default-src 'none'; sandbox");
    assert.equal(probe.node, 'undefinedundefined');
    assert.equal(probe.code, 4401);
    step('server pages are sandboxed, the page has no Node access, sockets connect');

    // The code editor needs web workers, which behave differently outside http(s).
    const web = executablePath
      ? path.join(path.dirname(executablePath), 'resources', 'web')
      : path.join(appDir, '..', 'frontend', 'dist');
    const worker = fs.readdirSync(path.join(web, 'assets')).find((f) => /editor\.worker.*\.js$/.test(f));
    if (worker) {
      const started = await page.evaluate((url) => new Promise((resolve) => {
        const w = new Worker(url, { type: 'module' });
        w.onerror = () => resolve(false);
        setTimeout(() => resolve(true), 1500);
      }), `/assets/${worker}`);
      assert.ok(started, 'editor worker must start');
      step('code editor worker starts');
    }

    await page.fill('#login-password', 'smoke-test-only');
    await page.click('button[type=submit]');
    await page.waitForURL('app://laconic/');
    await page.getByText('Smoke Tester').first().waitFor();
    await page.screenshot({ path: path.join(userData, 'signed-in.png') });
    if (process.env.LACONIC_SHOT) await page.screenshot({ path: process.env.LACONIC_SHOT });
    const stored = await page.evaluate(() => JSON.stringify({ ...sessionStorage, ...localStorage }));
    assert.ok(!stored.includes('smoke-token'), 'token must not be in web storage');
    const file = path.join(userData, 'token.bin');
    const encrypted = fs.existsSync(file);
    if (encrypted) assert.ok(!fs.readFileSync(file).includes('smoke-token'), 'token file is encrypted');
    assert.ok(seen.every((r) => !r.origin), 'no browser origin is sent to the server');
    step('signed in; token is not stored in plain text');

    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    const open = (route) => page.evaluate((to) => {
      history.pushState({}, '', to);
      dispatchEvent(new PopStateEvent('popstate'));
    }, route);

    await open('/projects');
    await page.getByRole('button', { name: 'New project' }).first().waitFor();
    step('projects page renders');

    await open(`/projects/${project.id}`);
    // Below 1024px the panel starts closed, as on the website.
    const showPanel = page.getByRole('button', { name: 'Show panel' });
    await page.getByRole('heading', { name: project.name }).waitFor();
    if (await showPanel.isVisible()) await showPanel.click();
    await page.getByText('hello.py').first().click();
    await page.locator('.monaco-editor .view-lines').filter({ hasText: 'from the server' }).waitFor();
    if (process.env.LACONIC_SHOT) await page.screenshot({ path: process.env.LACONIC_SHOT });
    step('project window opens a file in the code editor');

    // Downloads go through a blob link; make sure the window lockdown lets them start.
    await app.evaluate(({ session }, target) => {
      globalThis.downloads = [];
      session.defaultSession.on('will-download', (_event, item) => {
        item.setSavePath(`${target}/${item.getFilename()}`);
        globalThis.downloads.push(item.getFilename());
      });
    }, userData);
    await page.getByRole('tab', { name: 'Files' }).or(page.getByRole('button', { name: 'Files', exact: true })).first().click();
    await page.getByText('logo.png').first().click();
    await page.getByRole('button', { name: 'Download', exact: true }).click();
    for (let i = 0; i < 40 && !(await app.evaluate(() => globalThis.downloads.length)); i += 1) {
      await page.waitForTimeout(100);
    }
    assert.deepEqual(await app.evaluate(() => globalThis.downloads), ['logo.png']);
    step('file download works');
    assert.deepEqual(errors.filter((e) => /Content Security Policy|Failed to (load|fetch)|worker/i.test(e)), []);

    // Claude's access to this computer, with the native dialogs answered by the test.
    // Not under the temp folder: on Windows that is inside AppData, which is protected.
    share = fs.mkdtempSync(path.join(appDir, '.smoke-share-'));
    const report = path.join(share, 'report.txt');
    fs.writeFileSync(report, 'quarterly numbers');
    await app.evaluate(({ dialog }, folder) => {
      globalThis.prompts = [];
      globalThis.answer = 0;
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
      dialog.showMessageBox = async (_window, options) => {
        globalThis.prompts.push(options.message);
        return { response: globalThis.answer };
      };
    }, share);
    const pc = (op, args, session = 's1') => page.evaluate(
      (value) => window.laconicDesktop.pc.request(value),
      { sessionId: session, op, args, timeoutSeconds: 60 });
    const answer = (n) => app.evaluate((_electron, value) => { globalThis.answer = value; }, n);
    const prompts = () => app.evaluate(() => globalThis.prompts.length);

    // Not shared yet: the user is asked, and can allow once, for this session, or for good.
    const folders = async (session) => (await pc('list_folders', {}, session)).result;
    await answer(0);
    assert.deepEqual(await pc('read_file', { path: report }, 'new'), { ok: false, error: 'The user denied this' });
    await answer(1);
    assert.equal((await pc('read_file', { path: report }, 'new')).ok, true);
    assert.equal((await folders('new')).includes(share), false, 'allow once shares nothing');
    await answer(2);
    await pc('read_file', { path: report }, 'new');
    await answer(0);
    const sofar = await prompts();
    assert.equal((await pc('read_file', { path: report }, 'new')).ok, true);
    assert.equal(await prompts(), sofar);
    assert.equal((await folders('new')).includes(share), true);
    assert.equal((await folders('s9')).includes(share), false, 'only for that session');
    await answer(3);
    await pc('list_dir', { path: share }, 'keeper');
    assert.equal((await folders('s9')).includes(share), true, 'always share is remembered');
    await page.evaluate((folder) => window.laconicDesktop.pc.removeFolder(folder), share);
    assert.equal((await folders('new')).includes(share), false, 'removing ends session shares too');
    await page.evaluate(() => window.laconicDesktop.pc.addFolder());

    await answer(0);
    const denied = await pc('read_file', { path: report });
    assert.deepEqual(denied, { ok: false, error: 'The user denied this' });
    await answer(1);
    assert.deepEqual(await pc('read_file', { path: report }), { ok: true, result: 'quarterly numbers' });
    await answer(2);
    await pc('read_file', { path: report });
    const asked = await prompts();
    await answer(0);
    assert.equal((await pc('read_file', { path: report })).ok, true, 'allowed for this session');
    assert.equal(await prompts(), asked);
    assert.equal((await pc('read_file', { path: report }, 's2')).ok, false, 'other sessions still ask');

    assert.equal((await pc('write_file', { path: report, content: 'changed' })).ok, false);
    assert.equal(fs.readFileSync(report, 'utf8'), 'quarterly numbers');
    await answer(1);
    assert.equal((await pc('edit_file', { path: report, old_text: 'quarterly', new_text: 'yearly' })).ok, true);
    assert.equal(fs.readFileSync(report, 'utf8'), 'yearly numbers');

    const before = await prompts();
    assert.equal((await pc('read_file', { path: path.join(userData, 'token.bin') })).ok, false);
    assert.equal((await pc('delete_file', { path: report })).ok, false);
    assert.equal(await prompts(), before);
    step('folders: asked for unshared paths, asked before use, protected files stay closed');

    // The Terminal panel: a real shell in the chat's folder, left open while the app closes.
    const typed = await page.evaluate(async (folder) => {
      const { terminal } = window.laconicDesktop;
      let output = '';
      terminal.onData((chunk) => { if (chunk.sessionId === 'shell') output += chunk.data; });
      const opened = await terminal.open('shell', folder, 200, 30);
      if (!opened.ok) return opened.error;
      terminal.input('shell', 'cat report.txt\r');
      for (let i = 0; i < 200 && !output.includes('yearly numbers'); i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      const again = await terminal.open('shell', folder, 200, 30);
      return again.replay.includes('yearly numbers') ? 'ok' : `no answer: ${output}`;
    }, share);
    assert.equal(typed, 'ok');
    step('terminal runs a command in the folder and keeps its output');

    await app.close();
    app = await launch();
    page = await app.firstWindow();
    if (encrypted) {
      await page.getByText('Smoke Tester').first().waitFor();
      step('still signed in after a restart');
    } else {
      await page.waitForURL('app://laconic/login');
      console.log('skip - no secure store here, so sign-in is not kept');
    }
  } finally {
    await app?.close().catch(() => {});
    server.close();
    if (share) fs.rmSync(share, { recursive: true, force: true });
    fs.rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
