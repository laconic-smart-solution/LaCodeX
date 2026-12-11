const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const urls = require('../dist/urls.js');

test('server addresses are cleaned and limited to http(s)', () => {
  assert.equal(urls.normalizeServerUrl(' ai.example.com/ '), 'https://ai.example.com');
  assert.equal(urls.normalizeServerUrl('http://10.0.0.5:8080/lacx/'), 'http://10.0.0.5:8080/lacx');
  assert.equal(urls.normalizeServerUrl('https://a.example.com/?x=1#y'), 'https://a.example.com');
  for (const bad of ['', 'file:///etc/passwd', 'javascript:alert(1)', 'ftp://a', 'https://u:p@a.com']) {
    assert.equal(urls.normalizeServerUrl(bad), null, bad);
  }
});

test('only non-loopback http counts as unencrypted', () => {
  assert.equal(urls.isPlainTextRemote('http://ai.example.com'), true);
  assert.equal(urls.isPlainTextRemote('http://127.0.0.1:8000'), false);
  assert.equal(urls.isPlainTextRemote('https://ai.example.com'), false);
});

test('only app://laconic counts as the app', () => {
  assert.equal(urls.isAppUrl('app://laconic/projects'), true);
  for (const other of ['app://laconic.evil.com/', 'app://other/', 'https://laconic/', 'nonsense']) {
    assert.equal(urls.isAppUrl(other), false, other);
  }
});

test('web files cannot be read from outside the web folder', () => {
  const root = path.resolve('web');
  assert.equal(urls.resolveWebFile(root, '/assets/a.js'), path.join(root, 'assets', 'a.js'));
  for (const attempt of ['/../secret', '/%2e%2e/%2e%2e/secret', '/..%5c..%5csecret', '/a/../../secret']) {
    const file = urls.resolveWebFile(root, attempt);
    assert.ok(file === null || file.startsWith(root + path.sep), `${attempt} -> ${file}`);
  }
  assert.equal(urls.resolveWebFile(root, '/%00'), null);
  assert.equal(urls.resolveWebFile(root, '/%zz'), null);
});

test('only session and project deep links are accepted', () => {
  const id = '0f8fad5b-d9cb-469f-a165-70867728950e';
  assert.deepEqual(urls.parseDeepLink(`laconic://session/${id}`), { kind: 'session', id });
  assert.deepEqual(urls.parseDeepLink(`laconic://projects/${id}/`), { kind: 'projects', id });
  for (const bad of [`laconic://admin/${id}`, 'laconic://session/../x', `https://session/${id}`]) {
    assert.equal(urls.parseDeepLink(bad), null, bad);
  }
});
