const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { readProductVersion } = require('./product-version.cjs');

const root = path.join(__dirname, '..');
const version = readProductVersion(root);
const builder = path.join(
  root,
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'electron-builder.cmd' : 'electron-builder',
);

const result = spawnSync(builder, ['--publish', 'never'], {
  cwd: root,
  env: { ...process.env, LACONIC_PRODUCT_VERSION: version },
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

process.exit(result.status === null ? 1 : result.status);
