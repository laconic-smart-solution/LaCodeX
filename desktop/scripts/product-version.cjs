const fs = require('node:fs');
const path = require('node:path');

const VERSION = /^(\d{2})\.(\d{2})\.(\d{2})$/;

function readProductVersion(root = path.join(__dirname, '..')) {
  const file = path.join(root, 'product-version.json');
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  const version = typeof raw.version === 'string' ? raw.version.trim() : '';
  const match = VERSION.exec(version);
  if (!match) {
    throw new Error('product-version.json must contain a version like 01.00.00');
  }
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (major < 1 || major > 99 || minor > 99 || patch > 99) {
    throw new Error('product-version.json version parts must stay within 01-99, 00-99, and 00-99');
  }
  return version;
}

module.exports = { readProductVersion };
