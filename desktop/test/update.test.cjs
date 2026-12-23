const test = require('node:test');
const assert = require('node:assert/strict');
const { installerBuild, newestInstaller } = require('../dist/updatePick.js');

test('installer build comes from the published folder', () => {
  assert.equal(installerBuild('lacodex/desktop/42/Laconic-AI-Workspace-0.3.0-mac-universal.dmg'), 42);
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
