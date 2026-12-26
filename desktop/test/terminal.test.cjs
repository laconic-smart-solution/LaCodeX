const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { cleanSize, openTerminal, shellCommand, shellEnv } = require('../dist/terminal.js');
const { getLocalGitChanges } = require('../dist/local/workspace.js');

test('the terminal uses the shell people have on each system', () => {
  assert.match(shellCommand('win32', { SystemRoot: 'C:\\Windows' }).file, /^C:\\Windows\\System32\\.*powershell\.exe$/);
  assert.deepEqual(shellCommand('darwin', {}), { file: '/bin/zsh', args: ['-l'] });
  assert.equal(shellCommand('linux', { SHELL: '/usr/bin/fish' }).file, '/usr/bin/fish');
});

test('the terminal does not inherit settings that belong to the app', () => {
  const env = shellEnv({ PATH: '/bin', ELECTRON_RUN_AS_NODE: '1', LACONIC_USER_DATA: 'x', NODE_OPTIONS: '-r y' });
  assert.equal(env.PATH, '/bin');
  assert.deepEqual(Object.keys(env).sort(), ['COLORTERM', 'PATH', 'TERM_PROGRAM']);
});

test('odd sizes from the page are kept in range', () => {
  assert.deepEqual([0, 9999, 80.7, 'x', NaN].map((n) => cleanSize(n, 24)), [2, 500, 80, 24, 24]);
});

test('a folder that is gone gives a message instead of a shell', () => {
  const owner = { id: 1, isDestroyed: () => false, send() {}, once() {} };
  assert.equal(openTerminal(owner, 's1', path.join(os.tmpdir(), 'not-here-at-all'), 80, 24).ok, false);
  assert.equal(openTerminal(owner, 's1', 'relative', 80, 24).ok, false);
});

test('changed lines count edits and new text files, not pictures', async () => {
  // Not under the temp folder: on Windows that is inside AppData, which is protected.
  const dir = fs.mkdtempSync(path.join(__dirname, '.git-count-'));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: dir, stdio: 'pipe' });
  try {
    git('init', '-q');
    git('config', 'core.autocrlf', 'false');
    fs.writeFileSync(path.join(dir, 'a.txt'), 'one\ntwo\nthree\n');
    git('add', '.');
    git('commit', '-qm', 'first');
    fs.writeFileSync(path.join(dir, 'a.txt'), 'one\nTWO\nthree\nfour\n');
    fs.writeFileSync(path.join(dir, 'new.txt'), 'x\ny');
    fs.writeFileSync(path.join(dir, 'pic.png'), Buffer.from([1, 0, 10, 10, 10]));
    const { additions, deletions } = await getLocalGitChanges(dir, []);
    assert.deepEqual({ additions, deletions }, { additions: 4, deletions: 1 });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
