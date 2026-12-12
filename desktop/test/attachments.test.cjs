const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { saveAttachments, promptWithAttachments } = require('../dist/local/attachments.js');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'att-'));
const bytes = (text) => new TextEncoder().encode(text).buffer;

test('saves inside the project and hides the folder from git', () => {
  const folder = tmp();
  const [a] = saveAttachments(folder, [{ name: '..\\..\\evil.txt', data: bytes('hi') }]);
  assert.strictEqual(a.name, 'evil.txt');
  assert.match(a.path, /^\.laconic\/attachments\/[^/]+\/evil\.txt$/);
  assert.strictEqual(fs.readFileSync(path.join(folder, a.path), 'utf8'), 'hi');
  assert.strictEqual(fs.readFileSync(path.join(folder, '.laconic', '.gitignore'), 'utf8'), '*\n');
  assert.ok(promptWithAttachments('look', [a]).includes(a.path));
});

test('refuses a .laconic link that leaves the project', () => {
  const folder = tmp();
  const outside = tmp();
  fs.symlinkSync(outside, path.join(folder, '.laconic'), 'junction');
  assert.throws(() => saveAttachments(folder, [{ name: 'a.txt', data: bytes('x') }]), /outside/);
  assert.deepStrictEqual(fs.readdirSync(outside), []);
});

test('rejects bad input', () => {
  assert.throws(() => saveAttachments(tmp(), [{ name: 'a' }]), /Invalid/);
  assert.throws(() => saveAttachments(tmp(), new Array(11).fill({ name: 'a', data: bytes('') })), /up to/);
  assert.deepStrictEqual(saveAttachments(tmp(), undefined), []);
});
