import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { runClaude, extractJsonObject } from './advisor.js';

const pexecFile = promisify(execFile);

// --- hook templates: prefill the hook editor; the user still reviews the diff ---
// Hooks run on the host, so OS-specific templates are labelled rather than
// auto-picked (the server may be in a Linux container on a Mac host).
export const HOOK_TEMPLATES = [
  {
    id: 'notify-done-macos',
    event: 'Stop',
    title: 'Desktop notification when Claude finishes (macOS)',
    matcher: null,
    command: `osascript -e 'display notification "Claude finished" with title "Claude Code"'`,
    requires: 'macOS',
  },
  {
    id: 'notify-done-linux',
    event: 'Stop',
    title: 'Desktop notification when Claude finishes (Linux)',
    matcher: null,
    command: `notify-send "Claude Code" "Claude finished"`,
    requires: 'Linux with libnotify',
  },
  {
    id: 'notify-input-macos',
    event: 'Notification',
    title: 'Desktop notification when Claude needs you (macOS)',
    matcher: null,
    command: `osascript -e 'display notification "Claude needs your input" with title "Claude Code"'`,
    requires: 'macOS',
  },
  {
    id: 'git-context',
    event: 'SessionStart',
    title: 'Give Claude the repo\'s git status at session start',
    matcher: null,
    command: 'git status --short --branch 2>/dev/null | head -30',
    requires: 'git',
  },
  {
    id: 'prettier-on-edit',
    event: 'PostToolUse',
    title: 'Format files with Prettier after Claude edits them',
    matcher: 'Edit|Write',
    command: `jq -r '.tool_input.file_path // empty' | xargs -r npx --no-install prettier --write --ignore-unknown`,
    requires: 'jq, and prettier in the project',
    timeout: 30,
  },
  {
    id: 'prompt-log',
    event: 'UserPromptSubmit',
    title: 'Keep a local log of every prompt you send',
    matcher: null,
    command: `jq -c '{time: (now | todate), cwd, prompt}' >> "$HOME/.claude/prompt-log.jsonl"`,
    requires: 'jq',
  },
  {
    id: 'transcript-backup',
    event: 'PreCompact',
    title: 'Back up the full transcript before it is compacted',
    matcher: null,
    command: `mkdir -p "$HOME/.claude/transcript-backups" && jq -r .transcript_path | xargs -I{} cp {} "$HOME/.claude/transcript-backups/"`,
    requires: 'jq',
  },
];

// --- plugin discovery from the marketplaces the user already registered ---

let available = { at: 0, list: null };

async function loadAvailable() {
  if (available.list && Date.now() - available.at < 10 * 60_000) return available.list;
  const { stdout } = await pexecFile('claude', ['plugin', 'list', '--available', '--json'], {
    timeout: 120_000,
    maxBuffer: 64 * 1024 * 1024,
  });
  const d = JSON.parse(stdout);
  const list = (d.available || []).map((p) => ({
    id: p.pluginId,
    name: p.name,
    description: p.description || '',
    marketplace: p.marketplaceName,
    source: p.source?.url || p.source?.repo || null,
    installCount: p.installCount || 0,
  }));
  available = { at: Date.now(), list };
  return list;
}

export async function searchPlugins(query, installedIds, limit = 24) {
  const installed = new Set(installedIds);
  const q = String(query || '').toLowerCase().trim();
  const words = q.split(/\s+/).filter(Boolean);
  const list = (await loadAvailable()).filter((p) => !installed.has(p.id));
  const matches = words.length
    ? list.filter((p) => words.every((w) => `${p.name} ${p.description}`.toLowerCase().includes(w)))
    : list;
  return {
    total: matches.length,
    plugins: matches.sort((a, b) => b.installCount - a.installCount).slice(0, limit),
  };
}

// AI pick: rank candidates against what the user has and works on. Costs one
// headless claude call, only when the user asks for it.
export async function aiPick(inv, projects, model = 'haiku') {
  if (!['haiku', 'sonnet', 'opus'].includes(model)) throw Object.assign(new Error('Invalid model'), { status: 400 });
  const installedIds = inv.plugins.map((p) => p.id);
  const { plugins: candidates } = await searchPlugins('', installedIds, 200);
  const have = [
    ...inv.plugins.filter((p) => p.enabled).map((p) => `plugin ${p.name}: ${(p.description || '').slice(0, 100)}`),
    ...inv.skills.filter((s) => s.enabled).map((s) => `skill ${s.name}: ${s.description.slice(0, 100)}`),
    ...inv.hooks.map((h) => `hook ${h.event}${h.matcher ? `(${h.matcher})` : ''}: ${h.command}`),
  ].join('\n');
  const prompt = [
    'You recommend Claude Code plugins for one developer. Pick the 6 candidates most likely to help them,',
    'based on what they already have and the projects they work on. Do not pick anything that duplicates what they have.',
    `<their_setup>\n${have}\n</their_setup>`,
    `<recent_projects>\n${projects.join(', ') || '(unknown)'}\n</recent_projects>`,
    `<candidates>\n${candidates.map((p) => `${p.id}: ${p.description.slice(0, 160)}`).join('\n')}\n</candidates>`,
    'Reply with ONLY JSON: {"picks": [{"id": "<candidate id exactly>", "reason": "<one short sentence>"}]}',
  ].join('\n');
  const parsed = extractJsonObject(await runClaude(prompt, model));
  const byId = new Map(candidates.map((p) => [p.id, p]));
  // Keep only ids that really exist — never surface a hallucinated plugin.
  return (parsed?.picks || [])
    .filter((x) => byId.has(x.id))
    .map((x) => ({ ...byId.get(x.id), reason: String(x.reason || '') }));
}

const PLUGIN_ID = /^[A-Za-z0-9][\w.-]*@[A-Za-z0-9][\w.-]*$/;

export async function installPlugin(id) {
  if (!PLUGIN_ID.test(id || '')) throw Object.assign(new Error('Invalid plugin id'), { status: 400 });
  try {
    const { stdout } = await pexecFile('claude', ['plugin', 'install', id, '--scope', 'user', '--json'], {
      timeout: 180_000,
      maxBuffer: 8 * 1024 * 1024,
    });
    available.at = 0; // installed list changed
    return { id, result: stdout.trim() };
  } catch (err) {
    // e.g. a marketplace-declared install command that needs explicit acceptance:
    // that decision belongs in a terminal, not a one-click button.
    const detail = (err.stdout || err.stderr || err.message || '').trim().slice(0, 600);
    throw Object.assign(
      new Error(`claude plugin install failed — run \`claude plugin install ${id}\` in a terminal to see and answer any prompts. ${detail}`),
      { status: 502 }
    );
  }
}
