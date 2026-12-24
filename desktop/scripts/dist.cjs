const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { validateVersion, nextBuildVersion } = require('./product-version.cjs');
const { recordBuild } = require('./build-number.cjs');

async function packageDesktop(root, env, run = spawnSync) {
  const file = path.join(root, 'static', 'build.json');
  // Two packagers in one checkout would overwrite each other's embedded metadata.
  const lock = path.join(root, '.dist-lock');
  fs.mkdirSync(lock);
  try {
    const version = env.LACONIC_PRODUCT_VERSION !== undefined
      ? validateVersion(env.LACONIC_PRODUCT_VERSION)
      : await nextBuildVersion(root, env.FILE_SERVICE_URL);
    // Electron's native package version must be semver without leading zeros.
    const semver = version.split('.').map(Number).join('.');
    const previous = fs.existsSync(file) ? fs.readFileSync(file) : null;
    try {
      const build = recordBuild(root, env.BUILD_ID, version);
      console.log('Packaging Laconic AI Workspace ' + version + ' (build ' + build + ')');
      const result = run(process.execPath, [
        require.resolve('electron-builder/cli.js'), '--publish', 'never',
        '-c.directories.output=release/' + build, '-c.extraMetadata.version=' + semver,
      ], {
        cwd: root,
        env: { ...env, LACONIC_PRODUCT_VERSION: version },
        stdio: 'inherit',
      });
      if (result.error) throw result.error;
      if (result.status !== 0) throw new Error('Desktop packaging failed.');
    } catch (err) {
      if (previous) fs.writeFileSync(file, previous);
      else fs.rmSync(file, { force: true });
      throw err;
    }
  } finally {
    fs.rmdirSync(lock);
  }
}

if (require.main === module) {
  packageDesktop(path.join(__dirname, '..'), process.env)
    .catch((err) => { console.error(err.message); process.exitCode = 1; });
}

module.exports = { packageDesktop };
