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
const refused = (input) => assert.throws(() => paths.checkPath(input, rules), paths.AccessError, String(input));

test('paths inside a shared folder are allowed, including new files', () => {
  assert.equal(paths.checkPath(path.join(shared, 'notes.txt'), rules), path.join(shared, 'notes.txt'));
  assert.equal(paths.checkPath(path.join(shared, 'new', 'a.txt'), rules), path.join(shared, 'new', 'a.txt'));
});

test('nothing outside the shared folders, however it is spelled', () => {
  refused(path.join(secret, 'diary.txt'));
  refused(path.join(shared, '..', 'private', 'diary.txt'));
  refused(path.join(shared, 'escape', 'diary.txt'));
  refused(path.join(shared, 'escape', 'new.txt'));
  refused(path.join(blockedDir, 'sys.txt'));
  refused(path.join(shared, '.ssh', 'config'));
  refused(`${shared}-other${path.sep}x`);
  refused('relative/file.txt');
  refused('\\\\server\\share\\x');
  refused('//?/C:/x');
  refused(42);
});

test('Windows tricks are refused', { skip: process.platform !== 'win32' }, () => {
  for (const name of ['notes.txt:hidden', 'CON', 'nul.txt', 'notes.txt.', 'notes.txt ']) {
    refused(`${shared}\\${name}`);
  }
  assert.equal(paths.checkPath(path.join(shared.toUpperCase(), 'NOTES.TXT'), rules).toLowerCase(),
    path.join(shared, 'notes.txt').toLowerCase());
});

test('protected folders cannot be shared', () => {
  assert.throws(() => paths.checkGrant(blockedDir, rules.blocked), paths.AccessError);
  assert.equal(paths.checkGrant(shared, rules.blocked), shared);
});

test('search skips links, blocked folders and files that may hold secrets', async () => {
  const found = await ops.search(shared, 'find-me', rules.blocked);
  assert.match(found, /notes\.txt:2: find-me here/);
  assert.doesNotMatch(found, /private|system|secret-value|\.ssh/);
  assert.equal(paths.isSensitive(path.join(shared, '.env')), true);
});

test('edits replace exactly one occurrence', () => {
  assert.equal(ops.replaceOnce('a b c', 'b', 'x'), 'a x c');
  assert.throws(() => ops.replaceOnce('a a', 'a', 'x'), paths.AccessError);
  assert.throws(() => ops.replaceOnce('a', 'z', 'x'), paths.AccessError);
});

process.on('exit', () => fs.rmSync(root, { recursive: true, force: true }));
