const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { findCut, findTranscript, forkTranscript } = require('../dist/local/forkTranscript.js');

const SDK_ID = '11111111-2222-4333-8444-555555555555';
let n = 0;
const entry = (type, content, extra = {}, id) => ({ type, uuid: `u${++n}`, message: { id, content }, ...extra });
const text = (value) => [{ type: 'text', text: value }];
const entries = [
  { type: 'queue-operation' },
  entry('user', 'hi'),
  entry('user', 'a note', { isMeta: true }),
  entry('assistant', [{ type: 'thinking' }], {}, 'msg_1'),
  entry('assistant', text('Let me look.'), {}, 'msg_1'),
  entry('assistant', [{ type: 'tool_use', id: 'toolu_1' }], {}, 'msg_1'),
  entry('user', [{ type: 'tool_result', tool_use_id: 'toolu_1' }]),
  entry('assistant', text('helper'), { isSidechain: true }, 'msg_h'),
  entry('assistant', text('Done.'), {}, 'msg_2'),
  entry('user', 'hi\n\nThe user attached these files. They are saved'),
];

test('finds the message the server describes', () => {
  assert.strictEqual(findCut(entries, { role: 'assistant', message_id: 'msg_1', occurrence: 0 }), 4);
  assert.strictEqual(findCut(entries, { role: 'assistant', message_id: 'msg_2', occurrence: 0 }), 8);
  assert.strictEqual(findCut(entries, { role: 'user', text: 'hi', occurrence: 0 }), 1);
  assert.strictEqual(findCut(entries, { role: 'user', text: 'hi', occurrence: 1 }), 9);
  assert.strictEqual(findCut(entries, { role: 'user', text: null, occurrence: 0, reply_id: 'toolu_1' }), 1);
});

test('refuses a message it cannot find', () => {
  assert.strictEqual(findCut(entries, { role: 'assistant', message_id: 'gone', occurrence: 0 }), -1);
  assert.strictEqual(findCut(entries, { role: 'assistant', message_id: null, occurrence: 0 }), -1);
  assert.strictEqual(findCut(entries, { role: 'assistant', message_id: 'msg_h', occurrence: 0 }), -1);
  assert.strictEqual(findCut(entries, { role: 'user', text: 'other', occurrence: 0 }), -1);
  assert.strictEqual(findCut(entries, { role: 'user', text: null, occurrence: 0, reply_id: null }), -1);
});

test('copies into the new session folder and leaves the original alone', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fork-'));
  const from = path.join(root, 'old');
  const to = path.join(root, 'new');
  fs.mkdirSync(path.join(from, 'projects', 'D--demo'), { recursive: true });
  const file = path.join(from, 'projects', 'D--demo', `${SDK_ID}.jsonl`);
  const original = `${entries.map((e) => JSON.stringify(e)).join('\n')}\n{"type":"us`;
  fs.writeFileSync(file, original);

  assert.strictEqual(findTranscript(from, SDK_ID), file);
  assert.strictEqual(findTranscript(to, SDK_ID), null);
  assert.strictEqual(forkTranscript(file, to, { role: 'user', text: 'other', occurrence: 0 }), false);
  assert.strictEqual(fs.existsSync(to), false);

  assert.strictEqual(forkTranscript(file, to, { role: 'assistant', message_id: 'msg_1', occurrence: 0 }), true);
  const copy = fs.readFileSync(findTranscript(to, SDK_ID), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepStrictEqual(copy, JSON.parse(JSON.stringify(entries.slice(0, 5))));
  assert.strictEqual(fs.readFileSync(file, 'utf8'), original);
});
