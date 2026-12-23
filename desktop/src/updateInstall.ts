/** Windows silent update: wait until this app exits, install, then reopen. */

function cmdQuote(value: string): string {
  return `"${value.replace(/"/g, '')}"`;
}

export function windowsUpdateScript(installer: string, pid: number, appExe: string): string {
  return [
    '@echo off',
    'setlocal',
    'set /a tries=0',
    ':wait',
    `tasklist /FI "PID eq ${pid}" | find "${pid}" >nul`,
    'if %ERRORLEVEL%==0 (',
    '  set /a tries+=1',
    '  if %tries% geq 120 goto install',
    '  timeout /t 1 /nobreak >nul',
    '  goto wait',
    ')',
    ':install',
    `start "" /wait ${cmdQuote(installer)} /S --updated --force-run`,
    'timeout /t 2 /nobreak >nul',
    `start "" ${cmdQuote(appExe)}`,
    '',
  ].join('\r\n');
}

export function windowsUpdateLaunch(scriptPath: string): { file: string; args: string[] } {
  return {
    file: 'cmd.exe',
    args: ['/d', '/c', scriptPath],
  };
}
