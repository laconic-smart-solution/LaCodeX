const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { readProductVersion } = require('./product-version.cjs');
const { recordBuild } = require('./build-number.cjs');

const root = path.join(__dirname, '..');
const version = readProductVersion(root);
const build = recordBuild(root, process.env.BUILD_ID);
const result = spawnSync(process.execPath, [
  require.resolve('electron-builder/cli.js'), '--publish', 'never', '-c.directories.output=release/' + build,
], {
  cwd: root,
  env: { ...process.env, LACONIC_PRODUCT_VERSION: version },
  stdio: 'inherit',
});

process.exit(result.status === null ? 1 : result.status);
