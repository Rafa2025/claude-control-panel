import { test } from 'node:test';
import assert from 'node:assert/strict';
import { testHook, sampleEvent } from '../server/hooktest.js';

test('sample events carry the event name and its fields', () => {
  assert.equal(sampleEvent('PreToolUse').tool_name, 'Bash');
  assert.equal(sampleEvent('Stop').stop_hook_active, false);
  assert.throws(() => sampleEvent('Nope'), /Unknown hook event/);
});

test('the command reads the event on stdin', async () => {
  const r = await testHook({ event: 'UserPromptSubmit', command: 'cat' });
  assert.equal(r.code, 0);
  assert.equal(JSON.parse(r.stdout).hook_event_name, 'UserPromptSubmit');
  const ctx = await testHook({ event: 'UserPromptSubmit', command: 'echo remember the style guide' });
  assert.match(ctx.effect, /added to Claude/);
});

test('exit 2 and JSON decisions are explained', async () => {
  const blocked = await testHook({ event: 'PreToolUse', command: 'echo no >&2; exit 2' });
  assert.equal(blocked.code, 2);
  assert.equal(blocked.stderr.trim(), 'no');
  assert.match(blocked.effect, /Blocks the tool call/);
  const stop = await testHook({ event: 'Stop', command: `echo '{"decision":"block","reason":"check"}'` });
  assert.match(stop.effect, /Blocks stopping.*check/);
  const err = await testHook({ event: 'Stop', command: 'exit 1' });
  assert.match(err.effect, /non-blocking error/);
});

test('custom event JSON is used, and invalid JSON is refused', async () => {
  const r = await testHook({ event: 'Stop', command: 'cat', input: '{"stop_hook_active": true}' });
  assert.deepEqual(JSON.parse(r.stdout), { stop_hook_active: true });
  await assert.rejects(testHook({ event: 'Stop', command: 'cat', input: '{nope' }), /not valid JSON/);
});

test('a hung command is killed at the timeout', async () => {
  const r = await testHook({ event: 'Stop', command: 'sleep 5', timeout: 1 });
  assert.equal(r.timedOut, true);
  assert.match(r.effect, /Timed out/);
});
