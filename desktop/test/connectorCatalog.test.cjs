const test = require('node:test');
const assert = require('node:assert/strict');
const {
  builtinMatches,
  mcpServerName,
  parseDirectoryServers,
  rankConnectors,
  searchConnectors,
} = require('../dist/local/connectorCatalog.js');

test('google sheet finds the official Sheets connector', () => {
  const matches = builtinMatches('google sheet');
  assert.equal(matches[0].name, 'Google Sheets');
  assert.equal(matches[0].url, 'https://sheetsmcp.googleapis.com/mcp/v1');
});

test('directory rows without an https address are dropped', () => {
  const rows = parseDirectoryServers({
    servers: [
      { id: '1', type: 'remote', name: 'Gmail', slug: 'gmail-gmailmcp', remote: { url: 'https://gmailmcp.googleapis.com/mcp/v1' }, verified_tier: 'partner' },
      { id: '2', type: 'remote', name: 'Local only', slug: 'local-only', remote: { url: null } },
      { id: '3', type: 'local', name: 'Desktop', slug: 'desktop', remote: { url: 'https://example.com/mcp' } },
    ],
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].serverName, 'gmail-gmailmcp');
});

test('ranking prefers the named service over a loose mention', () => {
  const ranked = rankConnectors('gmail', [
    { id: 'a', name: 'Gmail', serverName: 'gmail', url: 'https://gmailmcp.googleapis.com/mcp/v1', tier: 'partner', oneLiner: 'Mail' },
    { id: 'b', name: 'Other', serverName: 'other', url: 'https://other.example/mcp', tier: 'community', oneLiner: 'Mentions gmail once' },
  ]);
  assert.equal(ranked[0].name, 'Gmail');
  assert.equal(ranked.length, 1);
});

test('search keeps built-in Sheets even if the directory is down', async () => {
  const matches = await searchConnectors('google sheets', async () => {
    throw new Error('offline');
  });
  assert.equal(matches[0].id, 'google-sheets');
});

test('server names stay within the MCP name rules', () => {
  assert.equal(mcpServerName('Google Drive'), 'google-drive');
  assert.ok(mcpServerName('a'.repeat(80)).length <= 32);
});
