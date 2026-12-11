const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const paths = require('../dist/pc/paths.js');
const ops = require('../dist/pc/ops.js');

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'laconic-pc-')));
const shared = path.join(root, 'shared');
const secret = path.join(root, 'private');
const blockedDir = path.join(shared, 'system');
for (const dir of [shared, secret, blockedDir, path.join(shared, '.ssh')]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(shared, 'notes.txt'), 'first line\nfind-me here\n');
fs.writeFileSync(path.join(shared, '.env'), 'find-me=secret-value');
fs.writeFileSync(path.join(shared, '.ssh', 'config'), 'find-me');
fs.writeFileSync(path.join(secret, 'diary.txt'), 'find-me private');
fs.writeFileSync(path.join(blockedDir, 'sys.txt'), 'find-me system');
fs.symlinkSync(secret, path.join(shared, 'escape'), 'junction');

const rules = { grants: [shared], blocked: [blockedDir] };
// Refused outright, or at least recognised as outside what was shared.
const resolve = (input) => paths.resolvePath(input, rules.blocked);
const refused = (input) => {
  let real;
  try {
    real = resolve(input);
  } catch (error) {
    assert.ok(error instanceof paths.AccessError, String(input));
    return;
  }
  assert.equal(paths.isShared(real, rules.grants), false, String(input));
};
const never = (input) => assert.throws(() => resolve(input), paths.AccessError, String(input));

test('paths inside a shared folder are allowed, including new files', () => {
  for (const file of [path.join(shared, 'notes.txt'), path.join(shared, 'new', 'a.txt')]) {
    assert.equal(resolve(file), file);
    assert.equal(paths.isShared(file, rules.grants), true);
  }
});

test('nothing outside the shared folders counts as shared, however it is spelled', () => {
  refused(path.join(secret, 'diary.txt'));
  refused(path.join(shared, '..', 'private', 'diary.txt'));
  refused(path.join(shared, 'escape', 'diary.txt'));
  refused(path.join(shared, 'escape', 'new.txt'));
  refused(`${shared}-other${path.sep}x`);
});

test('protected places and odd paths are refused even with the user asked', () => {
  never(path.join(blockedDir, 'sys.txt'));
  never(path.join(shared, '.ssh', 'config'));
  never('relative/file.txt');
  never('\\\\server\\share\\x');
  never('//?/C:/x');
  never(42);
});

test('Windows tricks are refused', { skip: process.platform !== 'win32' }, () => {
  for (const name of ['notes.txt:hidden', 'CON', 'nul.txt', 'notes.txt.', 'notes.txt ']) {
    never(`${shared}\\${name}`);
  }
  assert.equal(paths.isShared(resolve(path.join(shared.toUpperCase(), 'NOTES.TXT')), rules.grants), true);
});

test('a protected folder reached through a link is still protected', () => {
  const link = path.join(root, 'app-data');
  fs.symlinkSync(secret, link, 'junction');
  const blocked = paths.blockedFolders(root, {}, [link]);
  assert.throws(() => paths.resolvePath(path.join(secret, 'diary.txt'), blocked), paths.AccessError);
  assert.throws(() => paths.resolvePath(path.join(link, 'diary.txt'), blocked), paths.AccessError);
});

test('protected folders cannot be shared', () => {
  assert.throws(() => paths.checkGrant(blockedDir, rules.blocked), paths.AccessError);
  assert.equal(paths.checkGrant(shared, rules.blocked), shared);
});

test('search skips links, blocked folders and files that may hold secrets', async () => {
  const found = await ops.search(shared, 'find-me', rules.blocked);
  assert.match(found, /notes\.txt:2: find-me here/);
  // File names, not folder words: the macOS temp folder itself lives under /private.
  assert.doesNotMatch(found, /diary|sys\.txt|secret-value|\.ssh/);
  assert.equal(paths.isSensitive(path.join(shared, '.env')), true);
});

test('edits replace exactly one occurrence', () => {
  assert.equal(ops.replaceOnce('a b c', 'b', 'x'), 'a x c');
  assert.throws(() => ops.replaceOnce('a a', 'a', 'x'), paths.AccessError);
  assert.throws(() => ops.replaceOnce('a', 'z', 'x'), paths.AccessError);
});

process.on('exit', () => fs.rmSync(root, { recursive: true, force: true }));
