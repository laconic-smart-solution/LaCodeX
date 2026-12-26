// Download in the background. Installing always requires a user action.
import { app, BrowserWindow, dialog, net, shell } from 'electron';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { getServerUrl, loadToken } from './store';
import { startWindowsUpdate } from './updateInstall';
import { installerBuild, newestInstaller, type InstallerFile } from './updatePick';
import { isPlainTextRemote } from './urls';

export { installerBuild, newestInstaller };

export type UpdateState = 'idle' | 'downloading' | 'ready' | 'installing';
export interface UpdateStatus {
  state: UpdateState;
  build: number;
  current: number;
}

interface Download {
  build: number;
  file: string;
  server: string;
  digest: string;
  size: number;
}

const CHECK_MS = 4 * 60 * 60 * 1000;
let timer: NodeJS.Timeout | null = null;
let checking: AbortController | null = null;
let status: UpdateStatus = { state: 'idle', build: 0, current: 0 };
let download: Download | null = null;
let cancelHelper: (() => void) | null = null;
let lastCheck = 0;

export function installedBuild(appPath: string): number {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(appPath, 'static', 'build.json'), 'utf8'));
    return Number.isSafeInteger(raw.build) && raw.build > 0 ? raw.build : 0;
  } catch {
    return 0;
  }
}

export function updateStatus(): UpdateStatus {
  return status;
}

function setStatus(next: UpdateStatus): void {
  status = next;
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('desktop:update-status', status);
  }
}

async function removeStagedFiles(dir: string): Promise<void> {
  // Delete only files the updater creates, never an arbitrary directory tree.
  for (const name of ['setup.exe', 'UpdateHelper.exe', 'V-Ai.dmg', 'V-Ai.zip', 'V-Ai.AppImage', 'V-Ai.deb',
    'Laconic.dmg', 'Laconic.zip', 'Laconic.AppImage', 'Laconic.deb']) {
    await fs.promises.unlink(path.join(dir, name)).catch(() => {});
    await fs.promises.unlink(path.join(dir, name + '.part')).catch(() => {});
  }
  await fs.promises.rmdir(dir).catch(() => {});
}

function discard(item: Download | null): void {
  if (item) void removeStagedFiles(path.dirname(item.file));
}

async function cleanPreviousDownloads(): Promise<void> {
  const root = path.join(app.getPath('userData'), 'updates');
  const entries = await fs.promises.readdir(root, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (entry.isDirectory() && /^build-\d+-[a-zA-Z0-9]{6}$/.test(entry.name)) {
      await removeStagedFiles(path.join(root, entry.name));
    }
  }
}

export function resetUpdates(): void {
  checking?.abort();
  checking = null;
  cancelHelper?.();
  cancelHelper = null;
  discard(download);
  download = null;
  lastCheck = 0;
  setStatus({ state: 'idle', build: 0, current: status.current });
}

function valid(item: Download | null): item is Download {
  if (!item || item.server !== getServerUrl()) return false;
  try {
    return fs.statSync(item.file).size === item.size;
  } catch {
    return false;
  }
}

async function fetchUpdate(server: string, route: string, signal: AbortSignal, timeout: number) {
  const token = loadToken()?.token;
  if (!token || server !== getServerUrl()) throw new Error('Sign in to check for updates.');
  const response = await net.fetch(server + '/api/v1/desktop/installers' + route, {
    headers: { Authorization: 'Bearer ' + token },
    redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]),
  });
  if (response.status === 401) throw new Error('Sign in again to check for updates.');
  if (!response.ok) throw new Error('Update server returned HTTP ' + response.status + '.');
  return response;
}

async function downloadInstaller(server: string, latest: InstallerFile, signal: AbortSignal): Promise<Download> {
  const route = '/download?relativePath=' + encodeURIComponent(latest.relativePath);
  const response = await fetchUpdate(server, route, signal, 600_000);
  const size = latest.size || Number(response.headers.get('content-length'));
  if (!response.body || !Number.isSafeInteger(size) || size <= 0) {
    throw new Error('The server did not provide a valid installer size.');
  }
  const root = path.join(app.getPath('userData'), 'updates');
  await fs.promises.mkdir(root, { recursive: true });
  const dir = await fs.promises.mkdtemp(path.join(root, 'build-' + installerBuild(latest.relativePath) + '-'));
  const ext = path.extname(latest.originalFileName).toLowerCase();
  const file = path.join(dir, process.platform === 'win32' ? 'setup.exe' : 'V-Ai' + (ext === '.appimage' ? '.AppImage' : ext));
  const partial = file + '.part';
  const hash = createHash('sha256');
  try {
    const stream = Readable.fromWeb(response.body as import('node:stream/web').ReadableStream);
    await pipeline(stream, async function* (chunks) {
      let received = 0;
      for await (const chunk of chunks) {
        received += chunk.length;
        if (received > size) throw new Error('The installer exceeds its published size.');
        hash.update(chunk);
        yield chunk;
      }
      if (received !== size) throw new Error('The update download was incomplete.');
    }, fs.createWriteStream(partial, { flags: 'wx' }), { signal });
    if (process.platform === 'win32') {
      const handle = await fs.promises.open(partial, 'r');
      try {
        const header = Buffer.alloc(64);
        await handle.read(header, 0, header.length, 0);
        const signature = Buffer.alloc(4);
        await handle.read(signature, 0, 4, header.readUInt32LE(60));
        if (header.readUInt16LE(0) !== 0x5a4d || signature.readUInt32LE(0) !== 0x4550) {
          throw new Error('The downloaded file is not a Windows installer.');
        }
      } finally {
        await handle.close();
      }
    }
    await fs.promises.rename(partial, file);
    return { file, server, build: installerBuild(latest.relativePath), digest: hash.digest('hex'), size };
  } catch (err) {
    await fs.promises.unlink(partial).catch(() => {});
    await fs.promises.rmdir(dir).catch(() => {});
    throw err;
  }
}

export async function checkForUpdate(manual: boolean): Promise<void> {
  if (!app.isPackaged || status.state === 'installing') return;
  if (checking) {
    if (manual) await dialog.showMessageBox({ message: 'An update check or download is already in progress.' });
    return;
  }
  const check = new AbortController();
  checking = check;
  const current = installedBuild(app.getAppPath());
  try {
    const server = getServerUrl();
    const token = loadToken();
    if (!server || !token || token.expiresAt <= Date.now() / 1000) throw new Error('Sign in to check for updates.');
    if (isPlainTextRemote(server)) throw new Error('Use an HTTPS server for desktop updates.');
    const response = await fetchUpdate(server, '', check.signal, 20_000);
    const payload = await response.json() as { files?: InstallerFile[] };
    if (check.signal.aborted) return;
    if (!Array.isArray(payload?.files)) throw new Error('Invalid installer list.');
    const latest = newestInstaller(payload.files, process.platform);
    if (!latest) throw new Error('No installer is available for this platform.');
    const build = installerBuild(latest.relativePath);
    if (build <= current) {
      discard(download);
      download = null;
      setStatus({ state: 'idle', build: 0, current });
    } else if (status.build !== build || !valid(download)) {
      setStatus({ state: 'downloading', build, current });
      const next = await downloadInstaller(server, latest, check.signal);
      if (check.signal.aborted || server !== getServerUrl()) {
        discard(next);
        return;
      }
      discard(download);
      download = next;
      setStatus({ state: 'ready', build, current });
    }
    lastCheck = Date.now();
    if (manual) {
      await dialog.showMessageBox({
        type: 'info',
        message: build <= current ? 'V Ai is up to date.' :
          process.platform === 'win32' ? 'Update ready. Click Restart in the sidebar to install it.' :
            'Update ready. Click Show installer in the sidebar to open the download folder.',
      });
    }
  } catch (err) {
    if (check.signal.aborted) return;
    if (!valid(download)) {
      discard(download);
      download = null;
      setStatus({ state: 'idle', build: 0, current });
    } else {
      setStatus({ state: 'ready', build: download.build, current });
    }
    if (manual) await dialog.showMessageBox({
      type: 'error', message: 'Could not check for updates.',
      detail: err instanceof Error ? err.message : 'Try again later.',
    });
  } finally {
    if (checking === check) checking = null;
  }
}

export async function applyUpdate(hasPendingWork: () => boolean): Promise<{ ok: true } | { ok: false; error: string }> {
  if (status.state !== 'ready') return { ok: false, error: 'The update is not ready yet.' };
  if (!valid(download)) {
    resetUpdates();
    return { ok: false, error: 'The installer is missing or incomplete. Check for updates again.' };
  }
  if (process.platform !== 'win32') {
    shell.showItemInFolder(download.file);
    return { ok: true };
  }
  if (hasPendingWork()) return { ok: false, error: 'Wait for local chat activity to finish saving before restarting.' };
  const item = download;
  checking?.abort();
  setStatus({ ...status, state: 'installing' });
  try {
    const cancel = await startWindowsUpdate(path.join(app.getAppPath() + '.unpacked', 'dist', 'UpdateHelper.exe'),
      path.dirname(item.file), process.pid, status.build, item.digest);
    if (item !== download || hasPendingWork()) {
      cancel();
      if (item === download) setStatus({ ...status, state: 'ready' });
      return { ok: false, error: 'Restart cancelled. Finish local work and try again.' };
    }
    cancelHelper = cancel;
    setImmediate(() => { if (cancelHelper === cancel) app.quit(); });
    return { ok: true };
  } catch (err) {
    if (item === download) resetUpdates();
    return { ok: false, error: (err instanceof Error ? err.message : 'Update failed.') + ' Check for updates again.' };
  }
}

export function cancelUpdateQuit(): void {
  if (!cancelHelper) return;
  cancelHelper();
  cancelHelper = null;
  setStatus({ ...status, state: 'ready' });
  void dialog.showMessageBox({ message: 'Save your changes before restarting to update.' });
}

export function checkAfterSignIn(): void {
  if (Date.now() - lastCheck >= CHECK_MS) void checkForUpdate(false);
}

export function startUpdateChecks(): void {
  if (!app.isPackaged || timer) return;
  const expected = process.argv.find((value) => value.startsWith('--laconic-updated='));
  if (process.argv.includes('--laconic-update-failed') ||
      (expected && installedBuild(app.getAppPath()) < Number(expected.split('=')[1]))) {
    void dialog.showMessageBox({ type: 'error', message: 'The update did not finish. Check for updates again or reinstall V Ai.' });
  }
  void cleanPreviousDownloads().then(() => checkForUpdate(false));
  timer = setInterval(() => void checkForUpdate(false), CHECK_MS);
  timer.unref();
}
