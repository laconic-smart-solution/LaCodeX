const test = require('node:test');
const assert = require('node:assert/strict');
const { isMcpAuthNavigation, parseMcpProxy, proxyEnv } = require('../dist/local/mcpProxy.js');

test('accepts a configured tunnel and builds Claude proxy env', () => {
  const proxy = parseMcpProxy({
    enabled: true,
    url: 'http://proxy.example:8091',
    username: 'lacodex',
    password: 'secret',
  });
  assert.equal(proxy.url, 'http://proxy.example:8091');
  const env = proxyEnv(proxy);
  assert.match(env.HTTPS_PROXY, /^http:\/\/lacodex:secret@proxy.example:8091$/);
  assert.match(env.NO_PROXY, /127\.0\.0\.1/);
});

test('MCP sign-in may open https pages and the local callback only', () => {
  assert.equal(isMcpAuthNavigation('https://vercel.com/oauth/authorize'), true);
  assert.equal(isMcpAuthNavigation('http://127.0.0.1:19876/callback'), true);
  assert.equal(isMcpAuthNavigation('http://example.com/callback'), false);
  assert.equal(parseMcpProxy({ enabled: false }), null);
});
