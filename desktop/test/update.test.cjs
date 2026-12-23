const test = require('node:test');
const assert = require('node:assert/strict');
const { installerBuild, newestInstaller } = require('../dist/updatePick.js');
const { windowsUpdateLaunch, windowsUpdateScript } = require('../dist/updateInstall.js');

test('installer build comes from the published folder', () => {
  assert.equal(installerBuild('lacodex/desktop/42/Laconic-AI-Workspace-01.00.00-mac-universal.dmg'), 42);
  assert.equal(installerBuild('other/file.dmg'), 0);
});

test('newest installer prefers the platform file from the latest build', () => {
  const files = [
    { originalFileName: 'Laconic-old.dmg', relativePath: 'lacodex/desktop/3/Laconic-old.dmg', size: 1 },
    { originalFileName: 'Laconic-new.zip', relativePath: 'lacodex/desktop/9/Laconic-new.zip', size: 1 },
    { originalFileName: 'Laconic-new.dmg', relativePath: 'lacodex/desktop/9/Laconic-new.dmg', size: 1 },
    { originalFileName: 'Laconic.exe', relativePath: 'lacodex/desktop/8/Laconic.exe', size: 1 },
  ];
  assert.equal(newestInstaller(files, 'darwin')?.originalFileName, 'Laconic-new.dmg');
  assert.equal(newestInstaller(files, 'win32')?.originalFileName, 'Laconic.exe');
});

test('windows update waits for the app to exit, then installs silently and reopens', () => {
  const script = windowsUpdateScript("C:\\Users\\me\\Laconic's Setup.exe", 4242, "C:\\Users\\me\\Laconic AI Workspace.exe");
  const launch = windowsUpdateLaunch('C:\\Users\\me\\AppData\\Local\\Temp\\laconic-update\\apply-update.cmd');
  assert.equal(launch.file, 'cmd.exe');
  assert.match(script, /PID eq 4242/);
  assert.match(script, /Laconic's Setup\.exe/);
  assert.match(script, /\/S --updated --force-run/);
  assert.match(script, /Laconic AI Workspace\.exe/);
  assert.deepEqual(launch.args.slice(0, 2), ['/d', '/c']);
});
