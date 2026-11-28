import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { normalizeReport } from '../server/analyst.js';
import { scanTranscriptEvidence } from '../server/transcripts.js';

const ctx = {
  inv: { hooks: [], stages: [{ id: 'review' }], instructions: [] },
  plugins: [], skills: [], disablable: [],
  settingsHooks: [{ event: 'Stop', matcher: null, command: 'say hi' }],
};
const stages = new Set(['review']);

test('report: fields clipped, severities sorted, actions validated', () => {
  const r = normalizeReport({
    score: 140,
    summary: 'ok',
    strengths: ['a', '', 'b'],
    findings: [
      { severity: 'low', title: 'minor', stage: 'nope', actions: [{ type: 'plugin', id: 'invented@x' }] },
      { severity: 'high', title: 'noisy hook', stage: 'review', evidence: 'x'.repeat(900),
        actions: [{ type: 'remove-hook', event: 'Stop', matcher: null, command: 'say hi', why: 'w' }] },
      { severity: 'weird', title: '' },
      'junk',
    ],
  }, ctx, stages);
  assert.equal(r.score, 100);
  assert.deepEqual(r.strengths, ['a', 'b']);
  assert.deepEqual(r.findings.map((f) => f.title), ['noisy hook', 'minor']);
  assert.equal(r.findings[0].evidence.length, 500);
  assert.equal(r.findings[0].actions[0].type, 'remove-hook');
  assert.equal(r.findings[1].stage, null);
  assert.deepEqual(r.findings[1].actions, []);
});

test('report: missing or junk output degrades to empty', () => {
  assert.deepEqual(normalizeReport({}, ctx, stages), { score: null, summary: '', strengths: [], findings: [] });
});

test('transcript evidence: prompts, tools, hooks and corrections', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ccp-ev-')), 't.jsonl');
  const L = (o) => JSON.stringify(o);
  fs.writeFileSync(file, [
    L({ type: 'user', cwd: '/work/myproj', message: { content: 'build the thing' } }),
    L({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: {} }, { type: 'tool_use', name: 'Skill', input: { skill: 'pdf' } }] } }),
    L({ type: 'user', message: { content: [{ type: 'tool_result', content: 'ok' }] } }),
    L({ type: 'attachment', attachment: { type: 'hook_blocking_error', hookEvent: 'Stop', blockingError: { command: 'review.sh' } } }),
    L({ type: 'user', isMeta: true, message: { content: 'Stop hook feedback: …' } }),
    L({ type: 'user', message: { content: [{ type: 'text', text: "no, don't touch the tests" }] } }),
    L({ type: 'user', isSidechain: true, message: { content: 'actually ignore me' } }),
    'not json',
  ].join('\n'));
  const ev = await scanTranscriptEvidence(file);
  assert.equal(ev.project, 'myproj');
  assert.equal(ev.prompts, 2);
  assert.deepEqual(ev.tools, { Bash: 1, Skill: 1 });
  assert.deepEqual(ev.skills, { pdf: 1 });
  assert.deepEqual(ev.hooks, { 'hook_blocking_error · Stop · review.sh': 1 });
  assert.deepEqual(ev.corrections, ["no, don't touch the tests"]);
});

test('hook stats from removed hooks are marked as history', async () => {
  const { isRetired } = await import('../server/analyst.js');
  const inv = { hooks: [{ command: 'node -e "new loop"' }] };
  assert.equal(isRetired('hook_blocking_error · Stop · node -e "new', inv), false);
  assert.equal(isRetired("hook_blocking_error · Stop · grep -q 'old loop'", inv), true);
  assert.equal(isRetired('hook_additional_context · UserPromptSubmit · ', inv), false);
});
