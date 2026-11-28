import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';
import { CLAUDE_DIR, DATA_DIR } from './paths.js';

const pexecFile = promisify(execFile);
const SETTINGS_FILE = path.join(CLAUDE_DIR, 'settings.json');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');

const HOOK_EVENTS = [
  'SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PermissionRequest', 'PostToolUse',
  'Notification', 'SubagentStop', 'Stop', 'PreCompact', 'SessionEnd',
];

const bad = (msg) => Object.assign(new Error(msg), { status: 400 });

// --- plugins: always through the claude CLI ---

const PLUGIN_ID = /^[A-Za-z0-9][\w.-]*@[A-Za-z0-9][\w.-]*$/;

export async function setPluginEnabled(id, enabled) {
  if (!PLUGIN_ID.test(id || '')) throw bad('Invalid plugin id');
  try {
    const { stdout } = await pexecFile(
      'claude',
      ['plugin', enabled ? 'enable' : 'disable', id, '--scope', 'user', '--json'],
      { timeout: 60_000 }
    );
    return { id, enabled, result: stdout.trim() };
  } catch (err) {
    const detail = (err.stdout || err.stderr || err.message || '').trim();
    throw Object.assign(new Error(`claude plugin ${enabled ? 'enable' : 'disable'} failed: ${detail}`), { status: 502 });
  }
}

// --- hooks: the CLI has no hooks command, so settings.json is edited directly,
// only after the user confirms a diff of exactly this text ---

async function readSettingsText() {
  try {
    return await fs.readFile(SETTINGS_FILE, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return '{}\n';
    throw err;
  }
}

function validateHookOp(op) {
  if (!op || !['add', 'remove'].includes(op.action)) throw bad('action must be add or remove');
  if (!HOOK_EVENTS.includes(op.event)) throw bad('Unknown hook event');
  if (typeof op.command !== 'string' || !op.command.trim()) throw bad('command is required');
  if (op.matcher != null && typeof op.matcher !== 'string') throw bad('matcher must be a string');
  if (op.timeout != null && !(Number.isInteger(op.timeout) && op.timeout > 0 && op.timeout <= 600)) {
    throw bad('timeout must be 1–600 seconds');
  }
}

function applyOp(settings, op) {
  const hooks = (settings.hooks ||= {});
  const groups = (hooks[op.event] ||= []);
  const matcher = op.matcher?.trim() || null;
  const sameMatcher = (g) => (g.matcher ?? null) === matcher;

  if (op.action === 'add') {
    const hook = { type: 'command', command: op.command.trim() };
    if (op.timeout) hook.timeout = op.timeout;
    const group = groups.find(sameMatcher);
    if (group) (group.hooks ||= []).push(hook);
    else groups.push(matcher ? { matcher, hooks: [hook] } : { hooks: [hook] });
    return settings;
  }

  const group = groups.find(sameMatcher);
  const idx = group?.hooks?.findIndex((h) => h.command === op.command) ?? -1;
  if (idx === -1) throw Object.assign(new Error('Hook not found in settings.json'), { status: 404 });
  group.hooks.splice(idx, 1);
  if (group.hooks.length === 0) groups.splice(groups.indexOf(group), 1);
  if (groups.length === 0) delete hooks[op.event];
  if (Object.keys(hooks).length === 0) delete settings.hooks;
  return settings;
}

export async function previewHookChange(op) {
  validateHookOp(op);
  const before = await readSettingsText();
  let parsed;
  try {
    parsed = JSON.parse(before);
  } catch {
    throw Object.assign(new Error('settings.json is not valid JSON — fix it by hand first'), { status: 409 });
  }
  const after = JSON.stringify(applyOp(parsed, op), null, 2) + '\n';
  return { file: SETTINGS_FILE, before, after };
}

export async function applyHookChange(op, expectedBefore) {
  const { before, after } = await previewHookChange(op);
  if (before !== expectedBefore) {
    throw Object.assign(new Error('settings.json changed since the preview — review the diff again'), { status: 409 });
  }
  await fs.mkdir(BACKUP_DIR, { recursive: true });
  const backup = path.join(BACKUP_DIR, `settings-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  await fs.writeFile(backup, before);
  // Write through a symlinked settings.json (dotfile repos) instead of replacing the link.
  const target = await fs.realpath(SETTINGS_FILE).catch(() => SETTINGS_FILE);
  const tmp = `${target}.ccp-${process.pid}.tmp`;
  await fs.writeFile(tmp, after);
  await fs.rename(tmp, target);
  return { file: SETTINGS_FILE, backup };
}
