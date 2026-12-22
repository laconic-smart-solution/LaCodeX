const test = require('node:test');
const assert = require('node:assert/strict');
const { buildLocalSystemPrompt } = require('../dist/local/systemPrompt.js');

test('local sessions use a general assistant prompt', () => {
  const prompt = buildLocalSystemPrompt([], null);
  assert.match(prompt, /general assistant/);
  assert.match(prompt, /Do not turn a request into a coding project/);
  assert.match(prompt, /asks to connect a service/);
  assert.doesNotMatch(prompt, /claude_code/);
  assert.doesNotMatch(prompt, /You are Claude Code/);
});

test('connected servers are named and slash commands are not suggested', () => {
  const prompt = buildLocalSystemPrompt(['tiktok'], null);
  assert.match(prompt, /tiktok/);
  assert.match(prompt, /Do not tell the person to use a terminal, \/mcp, or claude.ai/);
  assert.match(prompt, /AdminHub is the Telegram connection/);
});

test('project CLAUDE.md is appended as untrusted guidance', () => {
  const prompt = buildLocalSystemPrompt([], '\n\n--- Project CLAUDE.md ---\nUse tabs');
  assert.match(prompt, /Use tabs/);
});
