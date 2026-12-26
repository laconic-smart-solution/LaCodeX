// Local project folder tree, file reading, and git status/diff helpers for the Agentic Window.
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { AccessError, isBlocked, isInside, isSensitive, resolvePath } from '../pc/paths';

const execFileAsync = promisify(execFile);

const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  '__pycache__',
  '.venv',
  'venv',
  'dist',
  'build',
  '.next',
  'target',
  '.mypy_cache',
  '.pytest_cache',
]);
const MAX_TREE_ENTRIES = 1500;
const MAX_READ_BYTES = 1024 * 1024;
const MAX_COUNTED_FILES = 500;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const IMAGE_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  avif: 'image/avif',
};

function imageMimeType(filePath: string): string | null {
  const ext = path.extname(filePath).slice(1).toLowerCase();
  return IMAGE_MIME[ext] ?? null;
}

export interface LocalTreeNode {
  path: string;
  name: string;
  type: 'file' | 'directory';
  size: number;
  children?: LocalTreeNode[];
}

export interface LocalGitChange {
  status: string;
  path: string;
}

export async function listLocalTree(
  projectFolder: string,
  relPath: string,
  blocked: string[],
  maxDepth = 3,
): Promise<{ root: LocalTreeNode; truncated: boolean; entries: number }> {
  const rootReal = resolvePath(projectFolder, blocked);
  const base = relPath ? resolvePath(path.resolve(rootReal, relPath), blocked) : rootReal;
  if (!isInside(base, rootReal)) {
    throw new AccessError('Path escapes the selected project folder');
  }

  let count = 0;
  let truncated = false;

  async function walk(dir: string, depth: number): Promise<LocalTreeNode> {
    const stat = await fs.stat(dir);
    const rel = path.relative(rootReal, dir).replace(/\\/g, '/');
    const node: LocalTreeNode = {
      path: rel,
      name: path.basename(dir),
      type: stat.isDirectory() ? 'directory' : 'file',
      size: stat.isDirectory() ? 0 : stat.size,
    };
    if (stat.isDirectory() && depth < maxDepth) {
      const dirents = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
      dirents.sort((a, b) => {
        if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
      const children: LocalTreeNode[] = [];
      for (const entry of dirents) {
        if (entry.isSymbolicLink()) continue;
        if (entry.isDirectory() && SKIP_DIRS.has(entry.name)) continue;
        const full = path.join(dir, entry.name);
        if (isBlocked(full, blocked)) continue;
        if (count >= MAX_TREE_ENTRIES) {
          truncated = true;
          break;
        }
        count += 1;
        if (entry.isDirectory()) {
          children.push(await walk(full, depth + 1));
        } else {
          const fstat = await fs.stat(full).catch(() => null);
          children.push({
            path: path.relative(rootReal, full).replace(/\\/g, '/'),
            name: entry.name,
            type: 'file',
            size: fstat?.size ?? 0,
          });
        }
      }
      node.children = children;
    }
    return node;
  }

  const root = await walk(base, 0);
  return { root, truncated, entries: count };
}

export async function readLocalFile(
  projectFolder: string,
  relPath: string,
  blocked: string[],
): Promise<{ path: string; content: string; size: number; sensitive: boolean }> {
  const rootReal = resolvePath(projectFolder, blocked);
  const full = resolvePath(path.resolve(rootReal, relPath), blocked);
  if (!isInside(full, rootReal)) {
    throw new AccessError('Path escapes the selected project folder');
  }
  const stat = await fs.stat(full);
  if (!stat.isFile()) throw new AccessError('Path is not a file');
  if (stat.size > MAX_READ_BYTES) {
    throw new AccessError('File is too large to preview in the editor');
  }
  const buf = await fs.readFile(full);
  if (buf.subarray(0, 8192).includes(0)) {
    throw new AccessError('Binary file cannot be displayed as text');
  }
  return {
    path: path.relative(rootReal, full).replace(/\\/g, '/'),
    content: buf.toString('utf8'),
    size: buf.length,
    sensitive: isSensitive(full),
  };
}

export async function readLocalImage(
  projectFolder: string,
  relPath: string,
  blocked: string[],
): Promise<{ path: string; mimeType: string; dataUrl: string; size: number }> {
  const rootReal = resolvePath(projectFolder, blocked);
  const full = resolvePath(path.resolve(rootReal, relPath), blocked);
  if (!isInside(full, rootReal)) {
    throw new AccessError('Path escapes the selected project folder');
  }
  const mimeType = imageMimeType(full);
  if (!mimeType) throw new AccessError('This file is not a previewable image');
  const stat = await fs.stat(full);
  if (!stat.isFile()) throw new AccessError('Path is not a file');
  if (stat.size > MAX_IMAGE_BYTES) {
    throw new AccessError('Image is too large to preview');
  }
  const buf = await fs.readFile(full);
  return {
    path: path.relative(rootReal, full).replace(/\\/g, '/'),
    mimeType,
    dataUrl: `data:${mimeType};base64,${buf.toString('base64')}`,
    size: buf.length,
  };
}

async function runGit(cwd: string, args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await execFileAsync('git', args, {
      cwd,
      timeout: 15_000,
      maxBuffer: 2 * 1024 * 1024,
      windowsHide: true,
    });
    return { code: 0, stdout, stderr };
  } catch (err) {
    const e = err as { code?: number; stdout?: string; stderr?: string };
    return { code: typeof e.code === 'number' ? e.code : 1, stdout: e.stdout ?? '', stderr: e.stderr ?? '' };
  }
}

export async function getLocalGitChanges(
  projectFolder: string,
  blocked: string[],
): Promise<{ isRepo: boolean; branch: string; files: LocalGitChange[]; additions: number; deletions: number }> {
  const rootReal = resolvePath(projectFolder, blocked);
  const res = await runGit(rootReal, ['status', '--porcelain=v1', '-b', '-uall']);
  if (res.code !== 0) {
    return { isRepo: false, branch: '', files: [], additions: 0, deletions: 0 };
  }
  const lines = res.stdout.split(/\r?\n/).filter(Boolean);
  const header = lines[0]?.startsWith('## ') ? lines[0].slice(3) : '';
  const branch = header.split('...')[0] || 'main';
  const files: LocalGitChange[] = lines.slice(1).map((line) => ({
    status: line.slice(0, 2),
    path: line.slice(3),
  }));
  return { isRepo: true, branch, files, ...(await countChangedLines(rootReal)) };
}

/** Lines added and removed since the last commit. New files count as added; pictures do not count. */
async function countChangedLines(root: string): Promise<{ additions: number; deletions: number }> {
  const [tracked, untracked] = await Promise.all([
    runGit(root, ['diff', 'HEAD', '--numstat', '--no-ext-diff']),
    runGit(root, ['ls-files', '--others', '--exclude-standard', '-z']),
  ]);
  let additions = 0;
  let deletions = 0;
  for (const line of tracked.code === 0 ? tracked.stdout.split('\n') : []) {
    const [added, removed] = line.split('\t');
    additions += Number(added) || 0;
    deletions += Number(removed) || 0;
  }
  const names = untracked.code === 0 ? untracked.stdout.split('\0').filter(Boolean) : [];
  for (const name of names.slice(0, MAX_COUNTED_FILES)) {
    try {
      const file = path.join(root, name);
      const info = await fs.lstat(file);
      if (!info.isFile() || info.size > MAX_READ_BYTES) continue;
      const data = await fs.readFile(file);
      if (data.length === 0 || data.includes(0)) continue;
      additions += data.toString('latin1').split('\n').length - (data[data.length - 1] === 10 ? 1 : 0);
    } catch {
      // Removed or locked while counting.
    }
  }
  return { additions, deletions };
}

export async function getLocalGitDiff(
  projectFolder: string,
  relPath: string | undefined,
  blocked: string[],
): Promise<{ diff: string; original: string | null; modified: string | null }> {
  const rootReal = resolvePath(projectFolder, blocked);
  let safeRel: string | undefined;
  if (relPath) {
    const full = resolvePath(path.resolve(rootReal, relPath), blocked);
    if (!isInside(full, rootReal)) throw new AccessError('Path escapes project folder');
    safeRel = path.relative(rootReal, full).replace(/\\/g, '/');
  }
  const diffArgs = ['diff', '--no-color', '--no-ext-diff'];
  if (safeRel) diffArgs.push('--', safeRel);
  const diffRes = await runGit(rootReal, diffArgs);

  let original: string | null = null;
  let modified: string | null = null;
  if (safeRel) {
    const headRes = await runGit(rootReal, ['show', `HEAD:${safeRel}`]);
    original = headRes.code === 0 ? headRes.stdout : '';
    try {
      const file = await readLocalFile(rootReal, safeRel, blocked);
      modified = file.content;
    } catch {
      modified = '';
    }
  }
  return { diff: diffRes.stdout, original, modified };
}
