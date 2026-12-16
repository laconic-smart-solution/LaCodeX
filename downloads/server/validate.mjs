// Checks for everything that comes from the network and ends up in a path or a header.

export const MAX_BUILD_DIGITS = 9;
const ALLOWED = new Set(['exe', 'dmg', 'zip', 'appimage', 'deb']);

export const isBuildId = (v) => typeof v === 'string' && /^[0-9]{1,9}$/.test(v);

/** A plain installer file name: no folders, no dot-dot, only an allowed extension. */
export function isInstallerName(v) {
  if (typeof v !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._+-]{0,150}$/.test(v) || v.includes('..')) return false;
  return ALLOWED.has(v.slice(v.lastIndexOf('.') + 1).toLowerCase());
}

export const isCommit = (v) => typeof v === 'string' && /^[0-9a-f]{7,40}$/i.test(v);
export const isVersion = (v) => typeof v === 'string' && /^\d+\.\d+\.\d+([-+][0-9A-Za-z.-]{1,40})?$/.test(v);

export function platformOf(name) {
  const n = name.toLowerCase();
  if (n.endsWith('.exe') || /win/.test(n)) return 'windows';
  if (n.endsWith('.dmg') || /mac|darwin/.test(n)) return 'macos';
  if (n.endsWith('.appimage') || n.endsWith('.deb')) return 'linux';
  return 'other';
}

/** The version in a name like Laconic-AI-Workspace-0.3.0-win-x64.exe, or null. */
export function versionFromName(name) {
  const m = /-(\d+\.\d+\.\d+)(?=[-.])/.exec(name);
  return m ? m[1] : null;
}

/** Compares a presented token with the real one without leaking where they differ. */
export async function sameToken(presented, expected) {
  const { createHash, timingSafeEqual } = await import('node:crypto');
  const hash = (s) => createHash('sha256').update(String(s)).digest();
  return timingSafeEqual(hash(presented), hash(expected));
}
