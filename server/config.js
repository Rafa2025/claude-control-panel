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
  const ordered = STAGES.flatMap((st) => rules.filter((r) => r.stage === st.id));
  return [
    BLOCK_START,
    '## Session pipeline (managed by Claude Control Panel)',
    '',
    'Follow these rules at each stage of every session.',
    '',
    ...ordered.map((r) => ruleLine(r.stage, r.text)),
    BLOCK_END,
  ].join('\n');
}

function validateInstructionOp(op) {
  if (!op || !['add', 'remove'].includes(op.action)) throw bad('action must be add or remove');
  if (!STAGE_IDS.has(op.stage)) throw bad('Unknown stage');
  if (typeof op.text !== 'string' || !op.text.trim()) throw bad('text is required');
  if (op.text.length > 800 || /[\r\n]|<!--|-->/.test(op.text)) throw bad('One line, up to 800 characters, no HTML comments');
}

const ruleLine = (stage, text) => `- **${STAGES.find((st) => st.id === stage).title}**: ${text} <!-- ccp:${stage} -->`;
const STAGE_ORDER = Object.fromEntries(STAGES.map((st, i) => [st.id, i]));

// Edit the managed block line by line, so anything the user wrote inside it by
// hand (notes, reworded headings, extra lines) survives.
function editBlock(block, op, text) {
  const lines = block.split('\n');
  const stageOf = (line) => {
    const m = RULE_RE.exec(line.trim());
    return m && STAGE_IDS.has(m[2]) ? { stage: m[2], text: m[1] } : null;
  };
  if (op.action === 'remove') {
    const idx = lines.findIndex((l) => { const r = stageOf(l); return r && r.stage === op.stage && r.text === text; });
    lines.splice(idx, 1);
    return lines.join('\n');
  }
  // Insert after the last rule of the same or an earlier stage; else before the
  // first rule; else just before the end marker.
  let at = -1;
  lines.forEach((l, i) => { const r = stageOf(l); if (r && STAGE_ORDER[r.stage] <= STAGE_ORDER[op.stage]) at = i + 1; });
  if (at === -1) at = lines.findIndex((l) => stageOf(l));
  if (at === -1) at = lines.length - 1;
  lines.splice(at, 0, ruleLine(op.stage, text));
  return lines.join('\n');
}

export async function previewInstructionChange(op) {
  validateInstructionOp(op);
  const before = await readClaudeMd();
  const text = op.text.trim();
  const rules = parseRules(before);
  const exists = rules.some((r) => r.stage === op.stage && r.text === text);
  if (op.action === 'add' && exists) throw bad('That rule already exists');
  if (op.action === 'remove' && !exists) throw Object.assign(new Error('Rule not found in CLAUDE.md'), { status: 404 });

  const a = before.indexOf(BLOCK_START);
  const b = before.indexOf(BLOCK_END);
  let after;
  if (a !== -1 && b > a) {
    // Replace only the managed block; the rest of the file is untouched.
    const block = before.slice(a, b + BLOCK_END.length);
    const remaining = rules.length + (op.action === 'add' ? 1 : -1);
    const edited = editBlock(block, op, text);
    // Last rule removed and nothing hand-written left: drop the whole block.
    const untouched = renderBlock([]);
    after = before.slice(0, a) + (remaining || edited !== untouched ? edited : '') + before.slice(b + BLOCK_END.length);
    if (!remaining && edited === untouched) after = after.replace(/\n{3,}$/, '\n\n').replace(/\n+$/, '\n');
  } else {
    after = `${before.replace(/\n*$/, before ? '\n\n' : '')}${renderBlock([{ stage: op.stage, text }])}\n`;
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

// --- history: every write above leaves a backup; restoring one is itself a
// diff-confirmed, stale-checked write (so it backs up the current file too) ---

const BACKUP_TARGETS = { 'settings.json': SETTINGS_FILE, 'CLAUDE.md': CLAUDE_MD };
const BACKUP_NAME = /^(settings\.json|CLAUDE\.md)-(\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z)$/;

export async function listBackups() {
  const names = await fs.readdir(BACKUP_DIR).catch(() => []);
  return names
    .map((name) => BACKUP_NAME.exec(name))
    .filter(Boolean)
    .map(([name, kind, stamp]) => ({
      name,
      kind,
      file: BACKUP_TARGETS[kind],
      time: stamp.replace(/T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z$/, 'T$1:$2:$3.$4Z'),
    }))
    .sort((a, b) => b.time.localeCompare(a.time));
}

export async function previewRestore(name) {
  const m = BACKUP_NAME.exec(typeof name === 'string' ? name : '');
  if (!m) throw bad('Unknown backup');
  const file = BACKUP_TARGETS[m[1]];
  let after;
  try {
    after = await fs.readFile(path.join(BACKUP_DIR, name), 'utf8');
  } catch {
    throw Object.assign(new Error('Backup not found'), { status: 404 });
  }
  const before = m[1] === 'CLAUDE.md' ? await readClaudeMd() : await readSettingsText();
  return { file, before, after };
}

export async function applyRestore(name, expectedBefore) {
  const { file, before, after } = await previewRestore(name);
  if (before !== expectedBefore) {
    throw Object.assign(new Error(`${path.basename(file)} changed since the preview — review the diff again`), { status: 409 });
  }
  const backup = await writeWithBackup(file, before, after, path.basename(file));
  return { file, backup };
}
