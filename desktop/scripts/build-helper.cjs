const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

function compileWindowsHelper(source, output) {
  const compiler = ['Framework64', 'Framework']
    .map((dir) => path.join(process.env.SystemRoot, 'Microsoft.NET', dir, 'v4.0.30319', 'csc.exe'))
    .find((file) => fs.existsSync(file));
  if (!compiler) throw new Error('The Windows build needs the .NET Framework 4 C# compiler.');
  execFileSync(compiler, ['/nologo', '/target:winexe', '/platform:anycpu', '/optimize+',
    '/reference:System.Windows.Forms.dll', '/out:' + path.resolve(output), path.resolve(source)],
    { windowsHide: true, stdio: 'inherit' });
}

/** node-pty ships its Mac helper without the run permission, and the terminal needs it. */
function allowTerminalHelper(root = 'node_modules/node-pty/prebuilds') {
  for (const arch of ['darwin-arm64', 'darwin-x64']) {
    const file = path.join(root, arch, 'spawn-helper');
    if (fs.existsSync(file)) fs.chmodSync(file, 0o755);
  }
}

if (require.main === module) {
  if (process.platform === 'win32') compileWindowsHelper('build/UpdateHelper.cs', 'dist/UpdateHelper.exe');
  else allowTerminalHelper();
}

module.exports = { compileWindowsHelper };
