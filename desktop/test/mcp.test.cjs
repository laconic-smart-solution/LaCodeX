const test = require('node:test');
const assert = require('node:assert/strict');
const { McpError, googleMcpHost, parseGoogleMcpAuth, summarize, toSdkConfig, validateMcpServer, withServer } = require('../dist/local/mcp.js');

const stdio = (extra = {}) => ({ name: 'tiktok', type: 'stdio', command: 'cmd', args: ['/c', 'npx', 'x'], ...extra });

test('accepts a local command and an https address', () => {
  assert.equal(validateMcpServer(stdio()).command, 'cmd');
  assert.equal(validateMcpServer({ name: 'remote', type: 'http', url: 'https://mcp.example.com/v1' }).type, 'http');
});

test('names: letters, numbers, _ and -, up to 32, no double underscore', () => {
  for (const name of ['', 'a b', 'x'.repeat(33), 'a__b', 'a/b', '../x']) {
    assert.throws(() => validateMcpServer(stdio({ name })), McpError, name);
  }
  assert.ok(validateMcpServer(stdio({ name: 'my-server_2' })));
});

test('addresses must be https with a host and no password', () => {
  for (const url of ['http://a.com', 'https://', 'https://u:p@a.com', 'ftp://a.com', 'nope']) {
    assert.throws(() => validateMcpServer({ name: 'r', type: 'http', url }), McpError, url);
  }
});

test('rejects bad commands, arguments and variable names', () => {
  assert.throws(() => validateMcpServer(stdio({ command: '' })), McpError);
  assert.throws(() => validateMcpServer(stdio({ command: 'a\nb' })), McpError);
  assert.throws(() => validateMcpServer(stdio({ args: 'x' })), McpError);
  assert.throws(() => validateMcpServer(stdio({ env: { 'A B': '1' } })), McpError);
  assert.throws(() => validateMcpServer({ name: 'x', type: 'other' }), McpError);
});

test('at most 30 servers; the same name replaces', () => {
  let list = [];
  for (let i = 0; i < 30; i += 1) list = withServer(list, validateMcpServer(stdio({ name: `s${i}` })));
  assert.throws(() => withServer(list, validateMcpServer(stdio({ name: 'extra' }))), /up to 30/);
  assert.equal(withServer(list, validateMcpServer(stdio({ name: 's3', command: 'new' }))).length, 30);
});

test('the SDK config withholds the device token and the summary hides values', () => {
  const spec = validateMcpServer(stdio({ env: { API_TOKEN: 'secret-value' } }));
  const cfg = toSdkConfig(spec);
  assert.equal(cfg.env.ANTHROPIC_AUTH_TOKEN, '');
  assert.equal(cfg.env.CLAUDE_CONFIG_DIR, '');
  assert.equal(cfg.env.API_TOKEN, 'secret-value');
  const shown = JSON.stringify(summarize(spec));
  assert.ok(shown.includes('API_TOKEN') && !shown.includes('secret-value'));
});

test('Google MCP servers get the pre-registered OAuth client', () => {
  const spec = validateMcpServer({ name: 'gmail', type: 'http', url: 'https://gmailmcp.googleapis.com/mcp/v1' });
  const auth = parseGoogleMcpAuth({
    enabled: true,
    client_id: 'laconic-client',
    client_secret: 'laconic-secret',
    callback_port: 19876,
  });
  const cfg = toSdkConfig(spec, auth);
  assert.equal(googleMcpHost(spec.url), 'gmailmcp.googleapis.com');
  assert.equal(cfg.oauth.clientId, 'laconic-client');
  assert.equal(cfg.oauth.clientSecret, 'laconic-secret');
  assert.equal(cfg.oauth.callbackPort, 19876);
  assert.equal(cfg.oauth.callbackHost, 'localhost');
  assert.match(cfg.oauth.scopes, /gmail\.readonly/);
  assert.equal(toSdkConfig(spec).oauth, undefined);
  const shown = JSON.stringify(summarize(spec));
  assert.ok(!shown.includes('laconic-secret'));
});
