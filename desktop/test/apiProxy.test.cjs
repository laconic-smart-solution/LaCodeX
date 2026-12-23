const test = require('node:test');
const assert = require('node:assert/strict');
const { cleanApiPath } = require('../dist/apiPath.js');

test('desktop API paths stay under /api', () => {
  assert.equal(cleanApiPath('/api/v1/users/me'), '/api/v1/users/me');
  assert.equal(cleanApiPath('/api/v1/files/download?path=a'), '/api/v1/files/download?path=a');
  for (const bad of ['/users/me', 'https://evil.example/api/v1', '/api/../secret', '/api/%2e%2e/secret', '/api\\v1']) {
    assert.equal(cleanApiPath(bad), null, bad);
  }
});
