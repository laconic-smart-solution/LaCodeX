const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { recordBuild } = require('../scripts/build-number.cjs');

// No network, installed app, or installer execution. Run the real download and
// status logic with a fake Electron boundary and in-memory installer responses.
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'laconic-check-'));
  fs.mkdirSync(path.join(root, 'static'));
  recordBuild(root, '57');
  const env = {
    root, requests: [], dialogs: [], quits: 0, server: 'https://test.example', token: 'test',
    status: 200, body: Buffer.alloc(80), build: 12220813,
  };
  env.body.write('MZ');
  env.body.writeUInt32LE(64, 60);
  env.body.write('PE', 64);
  const ext = process.platform === 'win32' ? 'exe' : process.platform === 'darwin' ? 'dmg' : 'deb';
  const file = 'Laconic.' + ext;
  function stub(name, exports) {
    const id = require.resolve(name);
    require.cache[id] = { id, loaded: true, exports };
    t.after(() => { delete require.cache[id]; });
  }
  stub('electron', {
    app: { isPackaged: true, getPath: () => root, getAppPath: () => root, quit: () => env.quits++ },
    BrowserWindow: { getAllWindows: () => [] },
    dialog: { showMessageBox: async (value) => env.dialogs.push(value) },
    shell: { showItemInFolder: (value) => { env.shown = value; } },
    net: { fetch: async (url) => {
      env.requests.push(url);
      if (url.includes('/download?')) return new Response(env.body);
      return Response.json({ files: [{
        relativePath: 'lacodex/desktop/' + env.build + '/' + file, originalFileName: file, size: 80,
      }] }, { status: env.status });
    } },
  });
  stub('../dist/store.js', {
    getServerUrl: () => env.server,
    loadToken: () => env.token && { token: env.token, expiresAt: env.expired ? 1 : Date.now() / 1000 + 3600 },
  });
  stub('../dist/updateInstall.js', {
    startWindowsUpdate: async () => {
      if (!env.helperReady) throw new Error('Blocked helper');
      return () => { env.cancelled = true; };
    },
  });
  const updater = require('../dist/update.js');
  t.after(() => {
    delete require.cache[require.resolve('../dist/update.js')];
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  });
  return { env, ...updater };
}

test('the packaged build matches its upload ID, including after a year boundary', async (t) => {
  const u = fixture(t);
  const id = recordBuild(u.env.root);
  assert.ok(id > 12312359);
  assert.equal(u.installedBuild(u.env.root), id);
  assert.throws(() => recordBuild(u.env.root, '../42'));
  assert.throws(() => recordBuild(u.env.root, '0'));
  u.env.build = id;
  await u.checkForUpdate(true);
  assert.equal(u.env.requests.length, 1);
  assert.equal(u.updateStatus().state, 'idle');
  assert.match(u.env.dialogs[0].message, /up to date/);
});

test('sign-in and server errors are not reported as up to date', async (t) => {
  const u = fixture(t);
  u.env.token = null;
  await u.checkForUpdate(true);
  assert.match(u.env.dialogs[0].detail, /Sign in/);
  u.env.token = 'test';
  u.env.status = 503;
  await u.checkForUpdate(true);
  assert.equal(u.env.dialogs[1].type, 'error');
  u.env.server = 'http://test.example';
  await u.checkForUpdate(true);
  assert.match(u.env.dialogs[2].detail, /HTTPS/);
  assert.equal(u.env.requests.length, 1);
});

test('partial downloads are cleaned and the next successful check is silent', async (t) => {
  const u = fixture(t);
  const bytes = u.env.body;
  u.env.body = bytes.subarray(0, 16);
  await u.checkForUpdate(false);
  assert.equal(u.updateStatus().state, 'idle');
  assert.deepEqual(fs.readdirSync(path.join(u.env.root, 'updates')), []);
  u.env.body = bytes;
  await u.checkForUpdate(false);
  assert.deepEqual(u.updateStatus(), { state: 'ready', current: 57, build: 12220813 });
  u.env.status = 503;
  await u.checkForUpdate(false);
  assert.equal(u.updateStatus().state, 'ready');
  assert.deepEqual(u.env.dialogs, []);
  u.env.server = 'https://changed.example';
  assert.equal((await u.applyUpdate(() => false)).ok, false);
  assert.equal(u.updateStatus().state, 'idle');
  assert.equal(u.env.quits, 0);
});

test('refreshing an expired token triggers a silent check immediately', async (t) => {
  const u = fixture(t);
  u.env.expired = true;
  await u.checkForUpdate(false);
  assert.equal(u.env.requests.length, 0);
  u.env.expired = false;
  u.env.build = 57;
  u.checkAfterSignIn();
  await new Promise((resolve) => setImmediate(resolve));
  u.checkAfterSignIn();
  assert.equal(u.env.requests.length, 1);
  assert.deepEqual(u.env.dialogs, []);
});

test('local work and helper errors keep the app open, other platforms reveal the installer', async (t) => {
  const u = fixture(t);
  await u.checkForUpdate(false);
  if (process.platform === 'win32') {
    assert.match((await u.applyUpdate(() => true)).error, /local chat/);
    assert.equal(u.updateStatus().state, 'ready');
    assert.match((await u.applyUpdate(() => false)).error, /Blocked helper/);
    assert.equal(u.updateStatus().state, 'idle');
  } else {
    assert.equal((await u.applyUpdate(() => false)).ok, true);
    assert.ok(fs.existsSync(u.env.shown));
  }
  assert.equal(u.env.quits, 0);
});

test('a cancelled quit disarms the helper and a retry quits once', { skip: process.platform !== 'win32' }, async (t) => {
  const u = fixture(t);
  u.env.helperReady = true;
  await u.checkForUpdate(false);
  const first = u.applyUpdate(() => false);
  assert.equal((await u.applyUpdate(() => false)).ok, false);
  assert.equal((await first).ok, true);
  assert.equal(u.updateStatus().state, 'installing');
  u.cancelUpdateQuit();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(u.env.cancelled, true);
  assert.equal(u.env.quits, 0);
  assert.equal(u.updateStatus().state, 'ready');
  assert.equal((await u.applyUpdate(() => false)).ok, true);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(u.env.quits, 1);
});
