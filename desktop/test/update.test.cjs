const test = require('node:test');
const assert = require('node:assert/strict');
const { installerBuild, newestInstaller } = require('../dist/updatePick.js');
const { startWindowsUpdate } = require('../dist/updateInstall.js');
const { compileWindowsHelper } = require('../scripts/build-helper.cjs');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');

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
  assert.equal(newestInstaller(files.slice(0, 2), 'darwin')?.originalFileName, 'Laconic-new.zip');
  assert.equal(newestInstaller(files, 'win32')?.originalFileName, 'Laconic.exe');
});

async function waitFor(check) {
  for (let i = 0; i < 200; i++) {
    if (check()) return;
    await delay(50);
  }
  assert.fail('Timed out waiting for the test app');
}

for (const outcome of ['success', 'failure', 'changed']) {
  test('Windows updater with stand-in installer: ' + outcome, { skip: process.platform !== 'win32' }, async () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "Laconic's test & 资料 "));
    const file = (name) => path.join(folder, name);
    const helper = path.resolve(__dirname, '../dist/UpdateHelper.exe');
    let parent;
    try {
      compileWindowsHelper(path.join(__dirname, 'updateFixture.cs'), file('Test Workspace.exe'));
      fs.copyFileSync(file('Test Workspace.exe'), file('setup.exe'));
      const hash = createHash('sha256').update(fs.readFileSync(file('setup.exe'))).digest('hex');
      if (outcome === 'failure') fs.writeFileSync(file('fail'), '');
      if (outcome === 'changed') fs.appendFileSync(file('setup.exe'), 'changed');
      parent = spawn(file('Test Workspace.exe'), [], { windowsHide: true, stdio: 'ignore' });
      await waitFor(() => fs.existsSync(file('running')));
      const ready = startWindowsUpdate(helper, folder, parent.pid, 123, hash);
      if (outcome === 'changed') {
        await assert.rejects(ready, /installer changed/);
        assert.equal(parent.exitCode, null);
        assert.equal(fs.existsSync(file('actions')), false);
        return;
      }
      await ready;
      await delay(100);
      assert.equal(fs.existsSync(file('actions')), false);
      fs.writeFileSync(file('quit'), '');
      await waitFor(() => fs.existsSync(file('actions')) && fs.readFileSync(file('actions'), 'utf8').includes('--laconic-'));
      assert.equal(fs.existsSync(file('running')), false);
      const restart = outcome === 'success' ? '--laconic-updated=123' : '--laconic-update-failed';
      assert.equal(fs.readFileSync(file('actions'), 'utf8'), '/S --updated\n' + restart + '\n');
    } finally {
      if (parent && parent.exitCode === null) parent.kill();
      fs.rmSync(folder, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
    }
  });
}
