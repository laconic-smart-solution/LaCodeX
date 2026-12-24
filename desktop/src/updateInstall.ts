import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

// The helper must acknowledge the actual parent process and the staged file
// before the application quits. A successful spawn alone does not ensure either.
export async function startWindowsUpdate(
  source: string, directory: string, pid: number, build: number, sha256: string,
): Promise<() => void> {
  const helper = path.join(directory, 'UpdateHelper.exe');
  await fs.promises.copyFile(source, helper);
  const child = spawn(helper, [String(pid), String(build), sha256], {
    detached: true,
    windowsHide: true,
    cwd: directory,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  return new Promise<() => void>((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('The update helper did not respond. Try again.'));
    }, 30_000);
    child.once('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(code === 2 ? 'The installer changed. Download the update again.' : 'The update helper stopped.'));
    });
    let message = '';
    child.stdout.setEncoding('utf8').on('data', (text) => {
      message += text;
      if (message.trim() !== 'READY') return;
      clearTimeout(timer);
      child.stdout.destroy();
      child.unref();
      resolve(() => { child.kill(); });
    });
  });
}
