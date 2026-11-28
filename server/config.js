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

// Back up `before`, then atomically write `after` — through a symlink (dotfile
// repos) rather than replacing it.
async function writeWithBackup(file, before, after, backupName) {
  await fs.mkdir(BACKUP_DIR, { recursive: true });
  const backup = path.join(BACKUP_DIR, `${backupName}-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  await fs.writeFile(backup, before);
  const target = await fs.realpath(file).catch(() => file);
  const tmp = `${target}.ccp-${process.pid}.tmp`;
  await fs.writeFile(tmp, after);
  await fs.rename(tmp, target);
  return backup;
}

export async function applyHookChange(op, expectedBefore) {
  const { before, after } = await previewHookChange(op);
  if (before !== expectedBefore) {
    throw Object.assign(new Error('settings.json changed since the preview — review the diff again'), { status: 409 });
  }
  const backup = await writeWithBackup(SETTINGS_FILE, before, after, 'settings.json');
  return { file: SETTINGS_FILE, backup };
}

// --- the session pipeline: stages, and the instructions that make them happen ---
// Hooks fire on fixed Claude Code events; behaviours like "clarify first" or "review
// before finishing" are instructions. Those live in a managed section of
// ~/.claude/CLAUDE.md, which Claude Code loads into every session.

export const STAGES = [
  { id: 'start', title: 'Session start', events: ['SessionStart'] },
  { id: 'prompt', title: 'User prompt', events: ['UserPromptSubmit'] },
  { id: 'clarify', title: 'Clarify', events: [] },
  { id: 'pretool', title: 'Before tools', events: ['PreToolUse'] },
  { id: 'permission', title: 'Permission', events: ['PermissionRequest'] },
  { id: 'execute', title: 'Execute', events: ['PostToolUse'] },
  { id: 'review', title: 'Review loop', events: ['Stop', 'SubagentStop'] },
  { id: 'ask', title: 'Ask the user', events: ['Notification'] },
  { id: 'end', title: 'Compact & end', events: ['PreCompact', 'SessionEnd'] },
];
const STAGE_IDS = new Set(STAGES.map((st) => st.id));

const CLAUDE_MD = path.join(CLAUDE_DIR, 'CLAUDE.md');
const BLOCK_START = '<!-- ccp:pipeline:start -->';
const BLOCK_END = '<!-- ccp:pipeline:end -->';
const RULE_RE = /^- \*\*[^*]+\*\*: (.+) <!-- ccp:([a-z]+) -->$/;

async function readClaudeMd() {
  try {
    return await fs.readFile(CLAUDE_MD, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return '';
    throw err;
  }
}

function parseRules(text) {
  const a = text.indexOf(BLOCK_START);
  const b = text.indexOf(BLOCK_END);
  if (a === -1 || b < a) return [];
  return text.slice(a, b).split('\n')
    .map((line) => RULE_RE.exec(line.trim()))
    .filter((m) => m && STAGE_IDS.has(m[2]))
    .map((m) => ({ stage: m[2], text: m[1] }));
}

export async function readInstructions() {
  return parseRules(await readClaudeMd());
}

function renderBlock(rules) {
  const title = Object.fromEntries(STAGES.map((st) => [st.id, st.title]));
  const ordered = STAGES.flatMap((st) => rules.filter((r) => r.stage === st.id));
  return [
    BLOCK_START,
    '## Session pipeline (managed by Claude Control Panel)',
    '',
    'Follow these rules at each stage of every session.',
    '',
    ...ordered.map((r) => `- **${title[r.stage]}**: ${r.text} <!-- ccp:${r.stage} -->`),
    BLOCK_END,
  ].join('\n');
}

function validateInstructionOp(op) {
  if (!op || !['add', 'remove'].includes(op.action)) throw bad('action must be add or remove');
  if (!STAGE_IDS.has(op.stage)) throw bad('Unknown stage');
  if (typeof op.text !== 'string' || !op.text.trim()) throw bad('text is required');
  if (op.text.length > 800 || /[\r\n]|<!--|-->/.test(op.text)) throw bad('One line, up to 800 characters, no HTML comments');
}

export async function previewInstructionChange(op) {
  validateInstructionOp(op);
  const before = await readClaudeMd();
  const text = op.text.trim();
  let rules = parseRules(before);
  if (op.action === 'add') {
    if (rules.some((r) => r.stage === op.stage && r.text === text)) throw bad('That rule already exists');
    rules.push({ stage: op.stage, text });
  } else {
    const n = rules.length;
    rules = rules.filter((r) => !(r.stage === op.stage && r.text === text));
    if (rules.length === n) throw Object.assign(new Error('Rule not found in CLAUDE.md'), { status: 404 });
  }
  const a = before.indexOf(BLOCK_START);
  const b = before.indexOf(BLOCK_END);
  let after;
  if (a !== -1 && b > a) {
    // Replace only the managed block; the rest of the file is untouched.
    const block = rules.length ? renderBlock(rules) : '';
    after = before.slice(0, a) + block + before.slice(b + BLOCK_END.length);
    if (!rules.length) after = after.replace(/\n{3,}$/, '\n\n').replace(/\n+$/, '\n');
  } else {
    after = `${before.replace(/\n*$/, before ? '\n\n' : '')}${renderBlock(rules)}\n`;
  }
  return { file: CLAUDE_MD, before, after };
}

export async function applyInstructionChange(op, expectedBefore) {
  const { before, after } = await previewInstructionChange(op);
  if (before !== expectedBefore) {
    throw Object.assign(new Error('CLAUDE.md changed since the preview — review the diff again'), { status: 409 });
  }
  const backup = await writeWithBackup(CLAUDE_MD, before, after, 'CLAUDE.md');
  return { file: CLAUDE_MD, backup };
}
