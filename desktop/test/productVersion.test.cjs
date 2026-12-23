const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readProductVersion } = require('../scripts/product-version.cjs');
const { productVersion } = require('../dist/productVersion.js');

test('installer product version is 01.00.00 until a release is recorded', () => {
  assert.equal(readProductVersion(), '01.00.00');
});

test('packaged app reports the product version file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'laconic-version-'));
  fs.writeFileSync(path.join(dir, 'product-version.json'), JSON.stringify({ version: '01.00.00' }));
  assert.equal(productVersion(dir), '01.00.00');
  fs.writeFileSync(path.join(dir, 'product-version.json'), JSON.stringify({ version: '0.3.0' }));
  assert.equal(productVersion(dir), '01.00.00');
});
