// Looks up the newest installer on the Laconic server and opens it after download.
import { app, dialog, net, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { getServerUrl, loadToken } from './store';
import { installerBuild, newestInstaller, type InstallerFile } from './updatePick';

export { installerBuild, newestInstaller };

const CHECK_MS = 4 * 60 * 60 * 1000;
let timer: NodeJS.Timeout | null = null;
let busy = false;

export function installedBuild(appPath: string): number {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(appPath, 'static', 'build.json'), 'utf8')) as { build?: unknown };
    return typeof raw.build === 'number' && Number.isInteger(raw.build) && raw.build > 0 ? raw.build : 0;
  } catch {
    return 0;
  }
}

function dismissedFile(): string {
  return path.join(app.getPath('userData'), 'update-dismissed.json');
}

function dismissedBuild(): number {
  try {
    const raw = JSON.parse(fs.readFileSync(dismissedFile(), 'utf8')) as { build?: unknown };
    return typeof raw.build === 'number' ? raw.build : 0;
  } catch {
    return 0;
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

async function downloadInstaller(relativePath: string, fileName: string): Promise<string> {
  const server = getServerUrl();
  const token = loadToken()?.token;
  if (!server || !token) throw new Error('Sign in before downloading the update.');
  const url = `${server}/api/v1/desktop/installers/download?relativePath=${encodeURIComponent(relativePath)}`;
  const response = await net.fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(600_000),
  });
  if (!response.ok) throw new Error('The update could not be downloaded.');
  const bytes = Buffer.from(await response.arrayBuffer());
  const target = path.join(app.getPath('temp'), fileName.replace(/[^\w.\-]+/g, '_'));
  fs.writeFileSync(target, bytes);
  return target;
}

export async function checkForUpdate(manual: boolean): Promise<void> {
  if (busy || !app.isPackaged) return;
  busy = true;
  try {
    const payload = (await apiJson('/api/v1/desktop/installers')) as { files?: InstallerFile[] } | null;
    const files = Array.isArray(payload?.files) ? payload.files : [];
    const latest = newestInstaller(files, process.platform);
    const remote = latest ? installerBuild(latest.relativePath) : 0;
    const current = installedBuild(app.getAppPath());
    if (!latest || remote <= current) {
      if (manual) {
        await dialog.showMessageBox({
          type: 'info',
          message: 'Laconic AI Workspace is up to date.',
          buttons: ['OK'],
        });
      }
      return;
    }
    if (!manual && dismissedBuild() === remote) return;
    const choice = await dialog.showMessageBox({
      type: 'info',
      message: 'A new Laconic AI Workspace is available.',
      detail: `This computer has build ${current || 'unknown'}. Build ${remote} is ready to download.`,
      buttons: ['Download', 'Later'],
      defaultId: 0,
      cancelId: 1,
    });
    if (choice.response !== 0) {
      fs.writeFileSync(dismissedFile(), JSON.stringify({ build: remote }));
      return;
    }
    const file = await downloadInstaller(latest.relativePath, latest.originalFileName);
    const openError = await shell.openPath(file);
    if (openError) {
      await dialog.showMessageBox({
        type: 'error',
        message: 'The update was downloaded, but it could not be opened.',
        detail: file,
        buttons: ['OK'],
      });
    }
  } catch (err) {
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

export function startUpdateChecks(): void {
  if (!app.isPackaged || timer) return;
  void checkForUpdate(false);
  timer = setInterval(() => void checkForUpdate(false), CHECK_MS);
  timer.unref();
}
