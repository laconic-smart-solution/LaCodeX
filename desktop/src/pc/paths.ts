// Which paths on this computer may be touched. Free of Electron so it can be unit-tested.
// Every request is checked here, in the app, whatever the server asks for.
import fs from 'node:fs';
import path from 'node:path';

const WINDOWS = process.platform === 'win32';
const CASELESS = WINDOWS || process.platform === 'darwin';
const DEVICE_NAME = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;
// Never available, even inside a granted drive.
const NEVER_NAMES = /^(\.ssh|\.gnupg|\.aws|\.azure|\.kube|system volume information|\$recycle\.bin)$/i;
// Readable only with a fresh approval each time, and left out of searches.
const SENSITIVE = /^(\.env(\..+)?|\.npmrc|\.netrc|\.git-credentials|id_(rsa|dsa|ecdsa|ed25519).*|.*\.(pem|key|pfx|p12|kdbx)|.*(credential|secret|password).*)$/i;

export class AccessError extends Error {}

function fold(value: string): string {
  return CASELESS ? value.toLowerCase() : value;
}

export function isInside(child: string, parent: string): boolean {
  const base = fold(parent.endsWith(path.sep) ? parent : parent + path.sep);
  return fold(child) === fold(parent) || fold(child).startsWith(base);
}

export function isSensitive(file: string): boolean {
  return SENSITIVE.test(path.basename(file));
}

/** The folders no grant can open. `extra` holds the app's own data folder. */
export function blockedFolders(home: string, env: NodeJS.ProcessEnv, extra: string[]): string[] {
  const list = [...extra];
  if (WINDOWS) {
    for (const name of ['SystemRoot', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432', 'ProgramData', 'APPDATA', 'LOCALAPPDATA']) {
      const value = env[name];
      if (value) list.push(value);
    }
    list.push(path.join(home, 'AppData'));
  } else {
    list.push('/etc', '/usr', '/bin', '/sbin', '/boot', '/proc', '/sys', '/dev', '/root', '/var/lib', '/private/etc', '/System', '/Library');
    list.push(path.join(home, 'Library'), path.join(home, '.config'), path.join(home, '.local', 'share', 'keyrings'));
  }
  // Requests are compared by their real location, so each protected folder is listed by its
  // real location too (on macOS, /var and /etc are links into /private).
  return list.flatMap((entry) => {
    const resolved = path.resolve(entry);
    try {
      return [resolved, realLocation(resolved)];
    } catch {
      return [resolved];
    }
  });
}

/** The real location of a path, following links and junctions; the last parts may not exist yet. */
function realLocation(target: string): string {
  const rest: string[] = [];
  let current = target;
  for (;;) {
    try {
      return path.join(fs.realpathSync.native(current), ...rest);
    } catch {
      let exists = true;
      try {
        fs.lstatSync(current);
      } catch {
        exists = false;
      }
      // A link whose target is missing could point anywhere.
      if (exists) throw new AccessError('That path cannot be resolved');
      const parent = path.dirname(current);
      if (parent === current) throw new AccessError('That drive or folder does not exist');
      rest.unshift(path.basename(current));
      current = parent;
    }
  }
}

function checkShape(input: unknown): string {
  if (typeof input !== 'string' || !input || input.length > 1000 || input.includes('\0')) {
    throw new AccessError('Give a full path');
  }
  if (/^[\\/]{2}/.test(input)) throw new AccessError('Network and device paths are not allowed');
  if (!path.isAbsolute(input) || (WINDOWS && !/^[A-Za-z]:[\\/]/.test(input))) {
    throw new AccessError('Give a full path, such as D:\\folder\\file.txt');
  }
  const parts = input.slice(WINDOWS ? 3 : 1).split(/[\\/]/).filter(Boolean);
  if (WINDOWS) {
    for (const part of parts) {
      // "name:stream", "CON" and "name. " are ways to reach something else than what is shown.
      if (part !== '.' && part !== '..' && (part.includes(':') || DEVICE_NAME.test(part) || /[. ]$/.test(part))) {
        throw new AccessError('That file name is not allowed');
      }
    }
  }
  return path.resolve(input);
}

export function isBlocked(real: string, blocked: string[]): boolean {
  return (
    blocked.some((folder) => isInside(real, folder)) ||
    real.split(path.sep).some((part) => NEVER_NAMES.test(part))
  );
}

/**
 * The real path a request points at, or a refusal. Whether the folder was shared is a
 * separate question (`isShared`): for unshared ones the user is asked.
 */
export function resolvePath(input: unknown, blocked: string[]): string {
  const real = realLocation(checkShape(input));
  if (isBlocked(real, blocked)) {
    throw new AccessError('That is a protected system or credentials folder');
  }
  return real;
}

export function isShared(real: string, grants: string[]): boolean {
  return grants.some((grant) => isInside(real, grant));
}

/** Checks a folder the user picked to share. */
export function checkGrant(folder: string, blocked: string[]): string {
  const real = realLocation(checkShape(folder));
  if (isBlocked(real, blocked)) {
    throw new AccessError('System, program and credentials folders cannot be shared.');
  }
  return real;
}
