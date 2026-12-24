const fs = require('node:fs');
const path = require('node:path');

// Old uploads mixed CI run numbers and MMddHHmm. Both are smaller than a
// Unix millisecond timestamp, which also keeps increasing across New Year.
function recordBuild(root, requested, version) {
  const value = requested || String(Date.now());
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new Error('BUILD_ID must be a positive safe integer without leading zeros.');
  }
  const build = Number(value);
  fs.writeFileSync(path.join(root, 'static', 'build.json'), JSON.stringify({ build, version }) + '\n');
  return build;
}

module.exports = { recordBuild };
