// Lists the test files itself. Windows cmd and Node 20 do not expand test/*.test.cjs.
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');

const files = fs
  .readdirSync('test')
  .filter((name) => name.endsWith('.test.cjs'))
  .map((name) => `test/${name}`);

if (files.length === 0) {
  console.error('No test files in desktop/test');
  process.exit(1);
}

const result = spawnSync(process.execPath, ['--test', ...files], { stdio: 'inherit' });
process.exit(result.status === null ? 1 : result.status);
