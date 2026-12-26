const fs = require('node:fs');
const path = require('node:path');

const VERSION = /^(?!00)\d{2}\.\d{2}\.\d{2}$/;
const INSTALLER = /^(?:Laconic-AI-Workspace|V-Ai)-((?!00)\d{2}\.\d{2}\.\d{2})-(?:win|mac|linux)-[\w-]+\.(?:exe|dmg|zip|AppImage|deb)$/i;

function validateVersion(version) {
  if (typeof version !== 'string' || !VERSION.test(version)) {
    throw new Error('Expected a desktop version between 01.00.00 and 99.99.99.');
  }
  return version;
}

function nextVersion(version) {
  const value = Number(validateVersion(version).replaceAll('.', ''));
  if (value === 999999) throw new Error('No version remains after 99.99.99');
  return String(value + 1).padStart(6, '0').match(/../g).join('.');
}

function readProductVersion(root) {
  const seed = validateVersion(JSON.parse(fs.readFileSync(path.join(root, 'product-version.json'), 'utf8')).version);
  const file = path.join(root, 'static', 'build.json');
  if (!fs.existsSync(file)) return seed;
  const { version } = JSON.parse(fs.readFileSync(file, 'utf8'));
  // Existing installations recorded a build ID only.
  return version !== undefined && validateVersion(version) > seed ? version : seed;
}

async function nextBuildVersion(root, serviceUrl) {
  let current = readProductVersion(root);
  if (serviceUrl) {
    const res = await fetch(serviceUrl.replace(/\/+$/, '') + '/api/file/v1/installers', {
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new Error('Cannot read published desktop versions. HTTP ' + res.status);
    const payload = await res.json();
    const files = payload?.data?.files;
    if (payload?.success === false || !Array.isArray(files)) throw new Error('Invalid installer list.');
    for (const file of files) {
      const relative = String(file?.relativePath ?? '').replaceAll('\\', '/').replace(/^\/+/, '');
      if (!relative.startsWith('lacodex/desktop/')) continue;
      const name = file.originalFileName || path.posix.basename(relative);
      const version = INSTALLER.exec(name)?.[1];
      if (version && version > current) current = version;
    }
  }
  return nextVersion(current);
}

// CI selects a single product version before the platform jobs fan out.
if (require.main === module) {
  nextBuildVersion(path.join(__dirname, '..'), process.env.FILE_SERVICE_URL)
    .then((version) => console.log(version))
    .catch((err) => { console.error(err.message); process.exitCode = 1; });
}

module.exports = { validateVersion, nextVersion, readProductVersion, nextBuildVersion };
