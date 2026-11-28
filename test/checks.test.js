import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hookScript, checkStopHooks, checkReviewLoopVersion } from '../server/checks.js';
import { REVIEW_LOOP_COMMAND, STOP_GUARD } from '../server/recommend.js';

test('hookScript finds the script a hook runs, not its outputs', () => {
  assert.deepEqual(hookScript('$HOME/.claude/hooks/x.py --flag'), { raw: '$HOME/.claude/hooks/x.py', direct: true });
  assert.deepEqual(hookScript('python3 ~/h.py'), { raw: '~/h.py', direct: false });
  assert.equal(hookScript('jq -c . >> "$HOME/log.jsonl"'), null);
  assert.equal(hookScript('echo hi'), null);
});

const oldLoop = { event: 'Stop', source: 'settings', command: `grep -q '"stop_hook_active": *true' && exit 0; echo '{"decision":"block","reason":"x"}'` };
const newLoop = { event: 'Stop', source: 'settings', command: REVIEW_LOOP_COMMAND };
const notify = { event: 'Stop', source: 'settings', command: 'say done' };

test('unguarded Stop hooks are flagged only when a review loop exists', () => {
  assert.equal(checkStopHooks([notify]).length, 0);
  assert.equal(checkStopHooks([oldLoop, notify]).length, 1);
  assert.equal(checkStopHooks([newLoop, { ...notify, command: STOP_GUARD + notify.command }]).length, 0);
});

test('the old always-blocking review loop gets an upgrade hint', () => {
  assert.equal(checkReviewLoopVersion([oldLoop]).length, 1);
  assert.equal(checkReviewLoopVersion([newLoop]).length, 0);
  assert.equal(checkReviewLoopVersion([notify]).length, 0);
});
