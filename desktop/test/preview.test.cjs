const test = require('node:test');
const assert = require('node:assert/strict');
const { cleanPreviewUrl, cleanPreviewBounds, scalePreviewBounds } = require('../dist/previewUrl.js');

test('preview accepts only http and https URLs', () => {
  assert.equal(cleanPreviewUrl('https://example.com/a'), 'https://example.com/a');
  assert.equal(cleanPreviewUrl('http://localhost:3000/'), 'http://localhost:3000/');
  for (const bad of ['file:///etc/passwd', 'javascript:alert(1)', 'https://user:pass@example.com', '', 12]) {
    assert.equal(cleanPreviewUrl(bad), null, String(bad));
  }
});

test('preview bounds must be finite and on-screen sized', () => {
  assert.deepEqual(cleanPreviewBounds({ x: 10.2, y: 20.8, width: 400, height: 300 }), {
    x: 10,
    y: 21,
    width: 400,
    height: 300,
  });
  assert.equal(cleanPreviewBounds({ x: 0, y: 0, width: -1, height: 10 }), null);
  assert.equal(cleanPreviewBounds({ x: 0, y: 0, width: 10 }), null);
});

test('preview bounds follow the window zoom', () => {
  assert.deepEqual(scalePreviewBounds({ x: 100, y: 40, width: 400, height: 300 }, 1.25), {
    x: 125,
    y: 50,
    width: 500,
    height: 375,
  });
  assert.deepEqual(scalePreviewBounds({ x: 10, y: 10, width: 20, height: 20 }, 0), {
    x: 10,
    y: 10,
    width: 20,
    height: 20,
  });
});
