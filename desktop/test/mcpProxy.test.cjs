const test = require('node:test');
const assert = require('node:assert/strict');
const { hostFromUrl, isMcpAuthNavigation, parseMcpProxy, proxyEnv, proxyRules } = require('../dist/local/mcpProxy.js');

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
  assert.equal(proxyRules(proxy), 'http=http://proxy.example:8091;https=http://proxy.example:8091');
});

test('keeps the https scheme when the tunnel is an HTTPS proxy', () => {
  const proxy = parseMcpProxy({
    enabled: true,
    url: 'https://ext-pxy.laconic.co.th',
    username: 'lacodex',
    password: 'secret',
  });
  assert.equal(proxy.url, 'https://ext-pxy.laconic.co.th');
  const env = proxyEnv(proxy);
  assert.match(env.HTTPS_PROXY, /^https:\/\/lacodex:secret@ext-pxy.laconic.co.th$/);
  assert.equal(
    proxyRules(proxy),
    'http=https://ext-pxy.laconic.co.th:443;https=https://ext-pxy.laconic.co.th:443',
  );
});

test('keeps the Laconic model host off the MCP tunnel', () => {
  const proxy = parseMcpProxy({
    enabled: true,
    url: 'https://ext-pxy.laconic.co.th',
    username: 'lacodex',
    password: 'secret',
  });
  const env = proxyEnv(proxy, [hostFromUrl('https://lacodex-web.laconic.co.th/api/v1/llm')]);
  assert.match(env.NO_PROXY, /lacodex-web\.laconic\.co\.th/);
  assert.match(env.no_proxy, /lacodex-web\.laconic\.co\.th/);
});

test('MCP sign-in may open https pages and the local callback only', () => {
  assert.equal(isMcpAuthNavigation('https://vercel.com/oauth/authorize'), true);
  assert.equal(isMcpAuthNavigation('http://127.0.0.1:19876/callback'), true);
  assert.equal(isMcpAuthNavigation('http://example.com/callback'), false);
  assert.equal(parseMcpProxy({ enabled: false }), null);
});
