/** Windows silent update: wait until this app exits, then install and reopen. */

export function windowsUpdateLaunch(installer: string, pid: number): { file: string; args: string[] } {
  const quoted = installer.replace(/'/g, "''");
  const script = [
    `try { Wait-Process -Id ${pid} -Timeout 90 -ErrorAction SilentlyContinue } catch {}`,
    `Start-Process -FilePath '${quoted}' -ArgumentList '/S','--updated','--force-run'`,
  ].join('; ');
  return {
    file: 'powershell.exe',
    args: ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', script],
  };
}
