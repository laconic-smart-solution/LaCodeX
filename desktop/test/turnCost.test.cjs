const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { savedCost, turnCostMeter } = require('../dist/local/turnCost.js');

const ID = '11111111-2222-4333-8444-555555555555';
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);

test('charges only what each turn added', () => {
  const cost = turnCostMeter(0);
  const turns = [0.0569, 0.117, 0.1225, 0.1297].map(cost);
  near(turns[1], 0.0601);
  near(turns.reduce((a, b) => a + b, 0), 0.1297);
});

test('ignores a zeroed crash result and notices totals that started over', () => {
  const cost = turnCostMeter(0.5);
  assert.strictEqual(cost(0), 0);
  near(cost(0.6), 0.1);
  near(cost(0.05), 0.05);
});

test('starts from the total saved in the transcript', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cost-'));
  const dir = path.join(root, 'projects', 'D--demo');
  fs.mkdirSync(dir, { recursive: true });
  const line = (sessionId, totalCostUSD) => JSON.stringify({ type: 'cost-state', sessionId, totalCostUSD });
  fs.writeFileSync(path.join(dir, `${ID}.jsonl`),
    [line(ID, 0.05), '{"type":"user"}', line(ID, 0.12), line('other', 9), '{"type":"cost-state","sess'].join('\n'));
  assert.strictEqual(savedCost(root, ID), 0.12);
  assert.strictEqual(savedCost(root, null), 0);
  assert.strictEqual(savedCost(root, 'missing'), 0);
  fs.rmSync(root, { recursive: true });
});
