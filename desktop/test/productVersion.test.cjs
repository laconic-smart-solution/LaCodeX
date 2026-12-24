const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { nextVersion, nextBuildVersion } = require('../scripts/product-version.cjs');
const { packageDesktop } = require('../scripts/dist.cjs');
const { productVersion } = require('../dist/productVersion.js');

function checkout(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'laconic-version-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'static'));
  fs.writeFileSync(path.join(dir, 'product-version.json'), JSON.stringify({ version: '01.00.00' }));
  return dir;
}

test('two-digit desktop versions carry from patch to minor to major', () => {
  for (const [before, after] of [
    ['01.00.00', '01.00.01'], ['01.00.09', '01.00.10'], ['01.00.99', '01.01.00'],
    ['01.01.99', '01.02.00'], ['01.99.99', '02.00.00'], ['09.99.99', '10.00.00'],
  ]) assert.equal(nextVersion(before), after);
  for (const invalid of ['00.01.00', '1.0.0', '01.99.100', '99.99.99']) {
    assert.throws(() => nextVersion(invalid));
  }
});

test('local packaging increments exactly once and rolls back a failed build', async (t) => {
  const dir = checkout(t);
  fs.writeFileSync(path.join(dir, 'static', 'build.json'), '{"build":57}');
  assert.equal(productVersion(dir), '01.00.00');
  const run = (_, args, { env }) => {
    assert.equal(env.LACONIC_PRODUCT_VERSION, productVersion(dir));
    assert.ok(args.includes('-c.extraMetadata.version=1.0.' + Number(productVersion(dir).slice(-2))));
    return { status: 0 };
  };
  await packageDesktop(dir, {}, run);
  assert.equal(productVersion(dir), '01.00.01');
  await assert.rejects(packageDesktop(dir, {}, () => ({ status: 1 })), /packaging failed/);
  assert.equal(productVersion(dir), '01.00.01');
  await packageDesktop(dir, {}, run);
  assert.equal(productVersion(dir), '01.00.02');
});

test('fresh runners share the version after the highest published installer', async (t) => {
  const names = ['01.99.99-mac-universal.dmg', '01.00.05-win-x64.exe', '01.98.01-linux-x64.AppImage'];
  const files = names.map((name) => ({
    originalFileName: 'Laconic-AI-Workspace-' + name, relativePath: 'lacodex/desktop/12/file',
  }));
  files.push({ originalFileName: 'Laconic-AI-Workspace-99.99.99-win-x64.exe', relativePath: 'other/file' });
  t.mock.method(globalThis, 'fetch', async (url) => {
    assert.equal(url, 'https://files.example/api/file/v1/installers');
    return Response.json({ data: { files } });
  });
  const version = await nextBuildVersion(checkout(t), 'https://files.example/');
  assert.equal(version, '02.00.00');
  for (let i = 0; i < 3; i++) {
    const dir = checkout(t);
    await packageDesktop(dir, { BUILD_ID: '123', LACONIC_PRODUCT_VERSION: version }, (_, args, opts) => {
      assert.ok(args.includes('-c.extraMetadata.version=2.0.0'));
      assert.equal(opts.env.LACONIC_PRODUCT_VERSION, version);
      return { status: 0 };
    });
    assert.equal(productVersion(dir), version);
  }
});

test('an unavailable publication list never silently resets the counter', async (t) => {
  const dir = checkout(t);
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 503 }));
  await assert.rejects(nextBuildVersion(dir, 'https://files.example'), /503/);
});
