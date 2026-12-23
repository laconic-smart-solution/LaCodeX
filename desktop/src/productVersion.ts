import fs from 'node:fs';
import path from 'node:path';

const VERSION = /^(\d{2})\.(\d{2})\.(\d{2})$/;
const FALLBACK = '01.00.00';

export function productVersion(appPath: string): string {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(appPath, 'product-version.json'), 'utf8')) as {
      version?: unknown;
    };
    const version = typeof raw.version === 'string' ? raw.version.trim() : '';
    const match = VERSION.exec(version);
    if (!match) return FALLBACK;
    const major = Number(match[1]);
    const minor = Number(match[2]);
    const patch = Number(match[3]);
    if (major < 1 || major > 99 || minor > 99 || patch > 99) return FALLBACK;
    return version;
  } catch {
    return FALLBACK;
  }
}
