import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { validateAdvisorActions, isReviewLoop, templatesFor, REVIEW_LOOP_COMMAND, STOP_GUARD } from '../server/recommend.js';

const ctx = {
  inv: { hooks: [], stages: [{ id: 'clarify' }, { id: 'review' }], instructions: [{ stage: 'review', text: 'Existing.' }] },
  plugins: [{ id: 'good@market', name: 'good', description: 'd' }],
  skills: [{ id: 'pdf', name: 'pdf', description: 'd' }],
  settingsHooks: [{ event: 'Stop', matcher: null, command: 'say hi' }],
  disablable: [{ id: 'old@market', name: 'old' }],
};

test('advisor actions: valid ones kept and normalised', () => {
  const out = validateAdvisorActions([
    { type: 'hook', event: 'PreToolUse', matcher: ' Bash ', command: ' ./x.sh ', timeout: 5, why: 'w' },
    { type: 'remove-hook', event: 'Stop', matcher: null, command: 'say hi' },
    { type: 'plugin', id: 'good@market' },
    { type: 'disable-plugin', id: 'old@market' },
    { type: 'skill', id: 'pdf' },
    { type: 'rule', stage: 'clarify', text: '  Ask   first. ' },
    { type: 'remove-rule', stage: 'review', text: 'Existing.' },
  ], ctx);
  assert.deepEqual(out.map((a) => a.type), ['hook', 'remove-hook', 'plugin', 'disable-plugin', 'skill', 'rule', 'remove-rule']);
  assert.equal(out[0].matcher, 'Bash');
  assert.equal(out[0].command, './x.sh');
  assert.equal(out[5].text, 'Ask first.');
});

test('advisor actions: anything not naming a real thing is dropped', () => {
  const out = validateAdvisorActions([
    { type: 'hook', event: 'Bogus', command: 'x' },
    { type: 'hook', event: 'Stop', command: '' },
    { type: 'remove-hook', event: 'Stop', matcher: null, command: 'not there' },
    { type: 'plugin', id: 'unknown@market' },
    { type: 'disable-plugin', id: 'good@market' },
    { type: 'skill', id: '../etc' },
    { type: 'rule', stage: 'nope', text: 'x' },
    { type: 'rule', stage: 'clarify', text: 'sneaky <!-- comment -->' },
    { type: 'rule', stage: 'review', text: 'Existing.' },
    { type: 'remove-rule', stage: 'review', text: 'Missing.' },
    { type: 'rm -rf' },
    null,
  ], ctx);
  assert.deepEqual(out, []);
  assert.deepEqual(validateAdvisorActions('not an array', ctx), []);
});

test('with a review loop, other Stop templates are guarded', () => {
  assert.ok(isReviewLoop({ event: 'Stop', command: REVIEW_LOOP_COMMAND }));
  const t = templatesFor([{ event: 'Stop', command: REVIEW_LOOP_COMMAND }]);
  for (const x of t.filter((x) => x.event === 'Stop' && x.id !== 'review-loop')) assert.ok(x.command.startsWith(STOP_GUARD));
});

// --- the review-loop hook itself, run as Claude Code runs it ---
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ccp-loop-'));
const line = (o) => JSON.stringify(o);
const user = (text) => line({ type: 'user', message: { role: 'user', content: text } });
const toolUse = (name) => line({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', name, input: {} }] } });
const toolResult = () => line({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', content: 'ok' }] } });
const say = () => line({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'done' }] } });
function runLoop(lines, extra = {}) {
  const file = path.join(dir, `${Math.random()}.jsonl`);
  if (lines) fs.writeFileSync(file, lines.join('\n') + '\n');
  return execFileSync('sh', ['-c', REVIEW_LOOP_COMMAND], { input: JSON.stringify({ transcript_path: file, stop_hook_active: false, ...extra }) }).toString();
}

test('review loop blocks after a turn that edited files or ran commands', () => {
  assert.match(runLoop([user('fix it'), toolUse('Read'), toolResult(), toolUse('Edit'), toolResult(), say()]), /"decision":"block"/);
  assert.match(runLoop([user('run it'), toolUse('Bash'), toolResult(), say()]), /"decision":"block"/);
});

test('review loop lets chat-only and read-only turns stop', () => {
  // an edit in an earlier turn does not count
  assert.equal(runLoop([user('old'), toolUse('Edit'), toolResult(), say(), user('thanks!'), say()]), '');
  assert.equal(runLoop([user('look'), toolUse('Read'), toolResult(), toolUse('Grep'), toolResult(), say()]), '');
});

test('review loop blocks at most once, and blocks if the transcript is unreadable', () => {
  assert.equal(runLoop([user('x'), toolUse('Edit'), say()], { stop_hook_active: true }), '');
  assert.match(runLoop(null), /"decision":"block"/);
});
