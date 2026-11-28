import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

// Point ~/.claude and data/ at a throwaway folder before the modules read them.
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'ccp-config-'));
process.env.HOME = tmp;
process.env.DATA_DIR = path.join(tmp, 'data');
const claudeDir = path.join(tmp, '.claude');
const settingsFile = path.join(claudeDir, 'settings.json');
const claudeMd = path.join(claudeDir, 'CLAUDE.md');
const cfg = await import('../server/config.js');

before(async () => { await fs.mkdir(claudeDir, { recursive: true }); });

const addHook = { action: 'add', event: 'Stop', matcher: null, command: 'echo hi', timeout: null };

test('hook ops are validated', async () => {
  await assert.rejects(cfg.previewHookChange({ ...addHook, event: 'Nope' }), /Unknown hook event/);
  await assert.rejects(cfg.previewHookChange({ ...addHook, command: '  ' }), /command is required/);
  await assert.rejects(cfg.previewHookChange({ ...addHook, timeout: 9999 }), /timeout/);
});

test('add then remove a hook, with backups and a stale check', async () => {
  await fs.writeFile(settingsFile, '{"model":"opus"}\n');
  const p = await cfg.previewHookChange(addHook);
  assert.deepEqual(JSON.parse(p.after).hooks.Stop, [{ hooks: [{ type: 'command', command: 'echo hi' }] }]);
  await assert.rejects(cfg.applyHookChange(addHook, 'stale'), (e) => e.status === 409);
  const r = await cfg.applyHookChange(addHook, p.before);
  assert.equal(await fs.readFile(r.backup, 'utf8'), '{"model":"opus"}\n');

  const rm = { action: 'remove', event: 'Stop', matcher: null, command: 'echo hi' };
  const p2 = await cfg.previewHookChange(rm);
  await cfg.applyHookChange(rm, p2.before);
  assert.deepEqual(JSON.parse(await fs.readFile(settingsFile, 'utf8')), { model: 'opus' });
  await assert.rejects(cfg.previewHookChange(rm), (e) => e.status === 404);
});

test('invalid settings.json is refused, not overwritten', async () => {
  await fs.writeFile(settingsFile, '{ broken');
  await assert.rejects(cfg.previewHookChange(addHook), (e) => e.status === 409);
  await fs.writeFile(settingsFile, '{}\n');
});

const rule = (stage, text, action = 'add') => ({ action, stage, text });
async function applyRule(op) {
  const p = await cfg.previewInstructionChange(op);
  await cfg.applyInstructionChange(op, p.before);
  return fs.readFile(claudeMd, 'utf8');
}

test('rules: block is created after existing text, kept in stage order', async () => {
  await fs.writeFile(claudeMd, '# Mine\n\nHand notes.\n');
  let text = await applyRule(rule('review', 'Check your work.'));
  assert.match(text, /^# Mine\n\nHand notes\.\n\n<!-- ccp:pipeline:start -->/);
  text = await applyRule(rule('clarify', 'Ask first.'));
  assert.ok(text.indexOf('Ask first.') < text.indexOf('Check your work.'));
  assert.deepEqual(await cfg.readInstructions(), [
    { stage: 'clarify', text: 'Ask first.' },
    { stage: 'review', text: 'Check your work.' },
  ]);
  await assert.rejects(cfg.previewInstructionChange(rule('clarify', 'Ask first.')), /already exists/);
  await assert.rejects(cfg.previewInstructionChange(rule('clarify', 'a <!-- b')), /HTML comments/);
});

test('rules: hand edits inside the managed block survive add and remove', async () => {
  let text = await fs.readFile(claudeMd, 'utf8');
  text = text.replace('Follow these rules at each stage of every session.', 'My own intro line.');
  await fs.writeFile(claudeMd, text);
  text = await applyRule(rule('execute', 'Be terse.'));
  assert.match(text, /My own intro line\./);
  text = await applyRule(rule('clarify', 'Ask first.', 'remove'));
  text = await applyRule(rule('execute', 'Be terse.', 'remove'));
  text = await applyRule(rule('review', 'Check your work.', 'remove'));
  // no rules left, but the hand-written line keeps the block
  assert.match(text, /My own intro line\./);
  assert.deepEqual(await cfg.readInstructions(), []);
});

test('rules: removing the last rule of an untouched block removes the block', async () => {
  await fs.writeFile(claudeMd, '# Mine\n');
  await applyRule(rule('ask', 'Ask when unsure.'));
  const text = await applyRule(rule('ask', 'Ask when unsure.', 'remove'));
  assert.equal(text, '# Mine\n');
});

test('backups are listed newest first and restore round-trips', async () => {
  const list = await cfg.listBackups();
  assert.ok(list.length >= 4);
  assert.ok(list.every((b, i) => i === 0 || list[i - 1].time >= b.time));
  const oldest = list.at(-1); // the first settings.json write
  assert.equal(oldest.kind, 'settings.json');
  const p = await cfg.previewRestore(oldest.name);
  assert.equal(p.after, '{"model":"opus"}\n');
  await assert.rejects(cfg.applyRestore(oldest.name, 'stale'), (e) => e.status === 409);
  await cfg.applyRestore(oldest.name, p.before);
  assert.equal(await fs.readFile(settingsFile, 'utf8'), '{"model":"opus"}\n');
  assert.equal((await cfg.listBackups()).length, list.length + 1); // the restore is undoable
});

test('restore refuses names outside the backup pattern', async () => {
  for (const name of ['../settings.json', 'settings.json', 'evil-2026-11-28T12-55-28-956Z', null]) {
    await assert.rejects(cfg.previewRestore(name), /Unknown backup/);
  }
});
