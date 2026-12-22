const test = require('node:test');
const assert = require('node:assert/strict');
const { mergeOAuthMaps, oauthScore, readOAuthMap } = require('../dist/local/mcpOAuth.js');

test('a complete sign-in outranks a partial record', () => {
  const partial = { serverName: 'vercel', accessToken: 'partial' };
  const complete = {
    serverName: 'vercel',
    accessToken: 'full',
    refreshToken: 'refresh',
    expiresAt: 10,
  };
  assert.ok(oauthScore(complete) > oauthScore(partial));
  const merged = mergeOAuthMaps(
    { 'vercel|1': partial },
    { 'vercel|1': complete },
  );
  assert.equal(merged['vercel|1'].refreshToken, 'refresh');
});

test('reads mcpOAuth from a Claude credentials file', () => {
  const map = readOAuthMap({
    mcpOAuth: {
      'gmail|1': { serverName: 'gmail', accessToken: 'token' },
    },
  });
  assert.equal(map['gmail|1'].serverName, 'gmail');
});
