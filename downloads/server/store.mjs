// Installers on disk: <data>/builds/<build number>/<file>, each with a <file>.json note.
// No shared index file, so several uploads of one build can finish at the same moment.
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { isBuildId, isInstallerName, platformOf, versionFromName } from './validate.mjs';

export class TooLarge extends Error {}

export function createStore({ dataDir, maxBytes, keepBuilds }) {
  const root = path.join(dataDir, 'builds');
  fs.mkdirSync(root, { recursive: true });

  const dirOf = (build) => path.join(root, build);

  async function sweepTemp() {
    for (const build of await fsp.readdir(root).catch(() => [])) {
      for (const f of await fsp.readdir(dirOf(build)).catch(() => [])) {
        if (!f.startsWith('.tmp-')) continue;
        const p = path.join(dirOf(build), f);
        const age = Date.now() - (await fsp.stat(p).catch(() => ({ mtimeMs: Date.now() }))).mtimeMs;
        if (age > 24 * 3600 * 1000) await fsp.rm(p, { force: true });
      }
    }
  }

  /** Streams a request body into <build>/<name>. Throws TooLarge when over the limit. */
  async function save(build, name, body, meta) {
    const dir = dirOf(build);
    await fsp.mkdir(dir, { recursive: true });
    const tmp = path.join(dir, `.tmp-${randomBytes(8).toString('hex')}`);
    const hash = createHash('sha256');
    let size = 0;
    const count = new Transform({
      transform(chunk, _enc, cb) {
        size += chunk.length;
        if (size > maxBytes) return cb(new TooLarge('too large'));
        hash.update(chunk);
        cb(null, chunk);
      },
    });
    try {
      await pipeline(body, count, fs.createWriteStream(tmp, { flags: 'wx', mode: 0o644 }));
      const note = { sha256: hash.digest('hex'), size, uploadedAt: new Date().toISOString(), ...meta };
      const final = path.join(dir, name);
      await fsp.writeFile(`${tmp}.json`, JSON.stringify(note));
      await fsp.rename(`${tmp}.json`, `${final}.json`);
      await fsp.rename(tmp, final);
      return note;
    } catch (err) {
      await fsp.rm(tmp, { force: true });
      await fsp.rm(`${tmp}.json`, { force: true });
      throw err;
    }
  }

  async function readNote(file) {
    try {
      return JSON.parse(await fsp.readFile(`${file}.json`, 'utf8'));
    } catch {
      return {};
    }
  }

  /** All builds, newest first. */
  async function list() {
    const builds = (await fsp.readdir(root).catch(() => [])).filter(isBuildId).sort((a, b) => Number(b) - Number(a));
    const out = [];
    for (const build of builds) {
      const files = [];
      for (const name of await fsp.readdir(dirOf(build)).catch(() => [])) {
        if (!isInstallerName(name)) continue;
        const file = path.join(dirOf(build), name);
        const stat = await fsp.stat(file).catch(() => null);
        if (!stat?.isFile()) continue;
        const note = await readNote(file);
        files.push({
          name,
          platform: platformOf(name),
          size: stat.size,
          sha256: note.sha256 ?? null,
          uploadedAt: note.uploadedAt ?? stat.mtime.toISOString(),
          version: note.version ?? versionFromName(name),
          commit: note.commit ?? null,
        });
      }
      if (files.length === 0) continue;
      files.sort((a, b) => a.name.localeCompare(b.name));
      out.push({
        build: Number(build),
        version: files.find((f) => f.version)?.version ?? null,
        commit: files.find((f) => f.commit)?.commit ?? null,
        createdAt: files.map((f) => f.uploadedAt).sort()[0],
        files: files.map(({ version, commit, ...f }) => f),
      });
    }
    return out;
  }

  /** The file's path if it is a finished installer; never a path built from unchecked input. */
  async function find(build, name) {
    if (!isBuildId(build) || !isInstallerName(name)) return null;
    const file = path.join(dirOf(build), name);
    const stat = await fsp.stat(file).catch(() => null);
    return stat?.isFile() ? { file, size: stat.size } : null;
  }

  /** Removes all but the newest builds. */
  async function prune() {
    const builds = (await fsp.readdir(root).catch(() => [])).filter(isBuildId).sort((a, b) => Number(b) - Number(a));
    for (const old of builds.slice(keepBuilds)) await fsp.rm(dirOf(old), { recursive: true, force: true });
  }

  return { save, list, find, prune, sweepTemp };
}
