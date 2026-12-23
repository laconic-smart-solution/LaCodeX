// Looks up the newest installer, downloads it in the background, and installs it on request.
import { app, BrowserWindow, dialog, net } from 'electron';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { getServerUrl, loadToken } from './store';
import { windowsUpdateLaunch, windowsUpdateScript } from './updateInstall';
import { installerBuild, newestInstaller, type InstallerFile } from './updatePick';

export { installerBuild, newestInstaller };

export type UpdateState = 'idle' | 'downloading' | 'ready' | 'installing';

export interface UpdateStatus {
  state: UpdateState;
  build: number;
  current: number;
}

const CHECK_MS = 4 * 60 * 60 * 1000;
let timer: NodeJS.Timeout | null = null;
let busy = false;
let status: UpdateStatus = { state: 'idle', build: 0, current: 0 };
let installerPath: string | null = null;

export function installedBuild(appPath: string): number {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(appPath, 'static', 'build.json'), 'utf8')) as { build?: unknown };
    return typeof raw.build === 'number' && Number.isInteger(raw.build) && raw.build > 0 ? raw.build : 0;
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

async function apiJson(pathname: string): Promise<unknown> {
  const server = getServerUrl();
  const token = loadToken()?.token;
  if (!server || !token) return null;
  const response = await net.fetch(`${server}${pathname}`, {
    headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) return null;
  return response.json();
}

async function downloadInstaller(relativePath: string, fileName: string, expectedSize: number): Promise<string> {
  const server = getServerUrl();
  const token = loadToken()?.token;
  if (!server || !token) throw new Error('Sign in before downloading the update.');
  const url = `${server}/api/v1/desktop/installers/download?relativePath=${encodeURIComponent(relativePath)}`;
  const response = await net.fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(600_000),
  });
  if (!response.ok || !response.body) throw new Error('The update could not be downloaded.');
  const dir = path.join(app.getPath('userData'), 'updates');
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, fileName.replace(/[^\w.\-]+/g, '_'));
  const partial = `${target}.part`;
  await pipeline(Readable.fromWeb(response.body as import('node:stream/web').ReadableStream), fs.createWriteStream(partial));
  const size = fs.statSync(partial).size;
  if (expectedSize > 0 && size !== expectedSize) {
    fs.rmSync(partial, { force: true });
    throw new Error('The update download stopped before the file was complete.');
  }
  fs.rmSync(target, { force: true });
  fs.renameSync(partial, target);
  return target;
}

export async function checkForUpdate(manual: boolean): Promise<void> {
  if (busy || !app.isPackaged) return;
  if (status.state === 'ready' || status.state === 'installing') {
    if (manual && status.state === 'ready') return;
    if (status.state === 'installing') return;
  }
  busy = true;
  const current = installedBuild(app.getAppPath());
  try {
    const payload = (await apiJson('/api/v1/desktop/installers')) as { files?: InstallerFile[] } | null;
    const files = Array.isArray(payload?.files) ? payload.files : [];
    const latest = newestInstaller(files, process.platform);
    const remote = latest ? installerBuild(latest.relativePath) : 0;
    if (!latest || remote <= current) {
      installerPath = null;
      setStatus({ state: 'idle', build: 0, current });
      if (manual) {
        await dialog.showMessageBox({
          type: 'info',
          message: 'Laconic AI Workspace is up to date.',
          buttons: ['OK'],
        });
      }
      return;
    }
    if (installerPath && status.build === remote && fs.existsSync(installerPath)) {
      setStatus({ state: 'ready', build: remote, current });
      return;
    }
    setStatus({ state: 'downloading', build: remote, current });
    installerPath = await downloadInstaller(latest.relativePath, latest.originalFileName, latest.size);
    setStatus({ state: 'ready', build: remote, current });
  } catch (err) {
    installerPath = null;
    setStatus({ state: 'idle', build: 0, current });
    if (manual) {
      await dialog.showMessageBox({
        type: 'error',
        message: 'Could not check for updates.',
        detail: err instanceof Error ? err.message : 'Try again later.',
        buttons: ['OK'],
      });
    }
  } finally {
    busy = false;
  }
}

export function applyUpdate(): { ok: true } | { ok: false; error: string } {
  if (status.state !== 'ready' || !installerPath || !fs.existsSync(installerPath)) {
    return { ok: false, error: 'The update is not ready yet.' };
  }
  if (process.platform !== 'win32') {
    return { ok: false, error: 'This computer installs updates from the downloaded file.' };
  }
  setStatus({ ...status, state: 'installing' });
  const dir = path.join(app.getPath('temp'), 'laconic-update');
  fs.mkdirSync(dir, { recursive: true });
  const scriptPath = path.join(dir, 'apply-update.cmd');
  fs.writeFileSync(scriptPath, windowsUpdateScript(installerPath, process.pid, process.execPath));
  const launch = windowsUpdateLaunch(scriptPath);
  const child = spawn(launch.file, launch.args, {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  child.unref();
  setTimeout(() => app.quit(), 400);
  return { ok: true };
}

export function startUpdateChecks(): void {
  if (!app.isPackaged || timer) return;
  void checkForUpdate(false);
  timer = setInterval(() => void checkForUpdate(false), CHECK_MS);
  timer.unref();
}
