const test = require('node:test');
const assert = require('node:assert/strict');
const { readAuthUrl, safeAuthUrl, serverStatus } = require('../dist/local/mcpAuth.js');

test('only https sign-in addresses are opened', () => {
  assert.equal(safeAuthUrl('https://business-api.tiktok.com/portal/auth'), 'https://business-api.tiktok.com/portal/auth');
  assert.equal(safeAuthUrl('http://localhost:1234/callback'), null);
  assert.equal(safeAuthUrl('javascript:alert(1)'), null);
  assert.equal(readAuthUrl({ authUrl: 'https://example.com/login' }), 'https://example.com/login');
  assert.equal(readAuthUrl({ authUrl: 'file:///tmp' }), null);
});

test('reads one server status by name', () => {
  const rows = [
    { name: 'tiktok', status: 'needs-auth' },
    { name: 'other', status: 'connected' },
  ];
  assert.equal(serverStatus(rows, 'tiktok'), 'needs-auth');
  assert.equal(serverStatus(rows, 'missing'), null);
});
