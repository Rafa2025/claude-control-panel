import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';
import { runClaude, extractJsonObject } from './claude.js';
import { CLAUDE_DIR } from './paths.js';
import { listSkills } from './skills.js';

const pexecFile = promisify(execFile);

// The review loop blocks the first Stop of a turn, once (stop_hook_active is true on
// the second), and only when the turn since the user's last prompt edited files or
// ran commands — chat replies and read-only research stop normally. If the
// transcript can't be read it blocks, as the plain review loop would. Written
// without single quotes so it fits in node -e '...'.
const REVIEW_LOOP_SCRIPT = [
  'let s="";process.stdin.on("data",(d)=>s+=d).on("end",()=>{',
  'let e={};try{e=JSON.parse(s)}catch{}',
  'if(e.stop_hook_active)return;',
  'let changed=true;',
  'try{const L=require("fs").readFileSync(e.transcript_path,"utf8").trim().split("\\n");changed=false;',
  'for(let i=L.length-1;i>=0;i--){let m;try{m=JSON.parse(L[i])}catch{continue}',
  'if(m.isSidechain||m.isMeta)continue;const c=m.message&&m.message.content;',
  'if(m.type==="user"){if(!(Array.isArray(c)&&c.length&&c.every((b)=>b.type==="tool_result")))break}',
  'else if(m.type==="assistant"&&Array.isArray(c)&&c.some((b)=>b.type==="tool_use"&&/^(Edit|Write|MultiEdit|NotebookEdit|Bash)$/.test(b.name))){changed=true;break}}',
  '}catch{changed=true}',
  'if(changed)console.log(`{"decision":"block","reason":"Before finishing: re-check the original request, verify every requirement is met (run tests or checks if they exist), fix anything missing, then stop with a short summary."}`)',
  '})',
].join('');
export const REVIEW_LOOP_COMMAND = `node -e '${REVIEW_LOOP_SCRIPT}'`;

// --- hook templates: prefill the hook editor; the user still reviews the diff ---
// Hooks run on the host, so OS-specific templates are labelled rather than
// auto-picked (the server may be in a Linux container on a Mac host).
export const HOOK_TEMPLATES = [
  {
    id: 'clarify-reminder',
    event: 'UserPromptSubmit',
    title: 'Clarify before working (adds a reminder to every prompt)',
    matcher: null,
    command: `echo 'Pipeline: if this request is non-trivial or ambiguous, ask clarifying questions first (AskUserQuestion; the grill-core and task-router skills help) until there are no loose ends, then do the work.'`,
    requires: 'nothing extra',
  },
  {
    id: 'review-loop',
    event: 'Stop',
    title: 'Review loop: make Claude check its work once before stopping (only after turns that changed things)',
    matcher: null,
    command: REVIEW_LOOP_COMMAND,
    requires: 'node; costs one extra model turn per reply that edited files or ran commands',
  },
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

// A Stop hook that blocks once (the review loop) makes Claude Code fire Stop twice
// per reply. Other Stop hooks then run twice too, unless guarded to the final stop.
export const STOP_GUARD = `grep -q '"stop_hook_active": *true' || exit 0; `;
export const isReviewLoop = (h) => h.event === 'Stop' && /stop_hook_active/.test(h.command || '') && /"decision"\s*:\s*"block"/.test(h.command || '');

// Templates as offered for this setup: with a review loop installed, other Stop
// templates fire only on the final stop.
export function templatesFor(hooks) {
  if (!hooks.some(isReviewLoop)) return HOOK_TEMPLATES;
  return HOOK_TEMPLATES.map((t) => (t.event === 'Stop' && t.id !== 'review-loop' ? { ...t, command: STOP_GUARD + t.command } : t));
}

// Ready-made rules for the CLAUDE.md pipeline section, one or more per stage.
export const INSTRUCTION_TEMPLATES = [
  { stage: 'clarify', text: 'For any non-trivial task, first ask the user clarifying questions until there are no loose ends (use AskUserQuestion; the grill-core and task-router skills help), then confirm the plan before starting.' },
  { stage: 'execute', text: 'Work token-efficiently: reuse installed skills, plugins and MCP tools instead of re-deriving, read only what you need, and do not repeat output.' },
  { stage: 'review', text: 'Loop until the task is actually done: verify against the original request (run tests or checks when they exist), fix gaps, and only then report.' },
  { stage: 'ask', text: 'If you need a decision or information only the user has, ask instead of guessing.' },
  { stage: 'ask', text: "If the task needs a skill or plugin that isn't installed but exists in a marketplace, name it and ask the user before installing it (claude plugin install <id>)." },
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
  // installedIds may hold names too (app-installed plugins have no catalog id)
  const list = (await loadAvailable()).filter((p) => !installed.has(p.id) && !installed.has(p.name));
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
  const installedNames = new Set(inv.plugins.map((p) => p.name));
  const { plugins: candidates0 } = await searchPlugins('', installedIds, 240);
  const candidates = candidates0.filter((p) => !installedNames.has(p.name)).slice(0, 200);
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

// --- plugin detail for the marketplace panel ---
// Always: the catalog entry. When the plugin ships inside a marketplace's local
// clone (e.g. most of claude-plugins-official), also its component inventory and
// token cost (`claude --plugin-dir <dir> plugin details`, static, runs nothing)
// and its README.

const detailCache = new Map();

function parseDetails(text) {
  const components = [];
  for (const m of text.matchAll(/^[ \t]+(Skills|Agents|Hooks|MCP servers|LSP servers|Commands) \((\d+)\)[ \t]*([^\n]*)$/gm)) {
    if (Number(m[2]) > 0) components.push({ kind: m[1], count: Number(m[2]), names: m[3].trim() });
  }
  const t = text.match(/Always-on:\s*~?([\d.,]+)\s*(k)?\s*tok/i);
  const alwaysOnTokens = t ? Math.round(parseFloat(t[1].replace(/,/g, '')) * (t[2] ? 1000 : 1)) : null;
  return { components, alwaysOnTokens };
}

export async function pluginDetail(id) {
  if (!PLUGIN_ID.test(id || '')) throw Object.assign(new Error('Invalid plugin id'), { status: 400 });
  if (detailCache.has(id)) return detailCache.get(id);
  const base = (await loadAvailable()).find((p) => p.id === id);
  if (!base) throw Object.assign(new Error('Plugin not in your marketplaces'), { status: 404 });
  const detail = { ...base };

  let known = {};
  try {
    known = JSON.parse(await fs.readFile(path.join(CLAUDE_DIR, 'plugins', 'known_marketplaces.json'), 'utf8'));
  } catch { /* no local clones known */ }
  const root = known[base.marketplace]?.installLocation;
  if (root) {
    let entry = null;
    try {
      const mk = JSON.parse(await fs.readFile(path.join(root, '.claude-plugin', 'marketplace.json'), 'utf8'));
      entry = (mk.plugins || []).find((p) => p.name === base.name) || null;
    } catch { /* marketplace without a readable manifest */ }
    if (entry) {
      Object.assign(detail, {
        author: entry.author?.name || null,
        category: entry.category || null,
        version: entry.version || null,
        homepage: entry.homepage || null,
        keywords: entry.keywords || [],
      });
      const dir = typeof entry.source === 'string' ? path.resolve(root, entry.source) : null;
      if (dir && dir.startsWith(path.resolve(root) + path.sep) && (await fs.stat(dir).catch(() => null))?.isDirectory()) {
        try {
          const { stdout } = await pexecFile('claude', ['--plugin-dir', dir, 'plugin', 'details', base.name], { timeout: 30_000 });
          Object.assign(detail, parseDetails(stdout));
        } catch { /* inventory is a bonus */ }
        const readme = await fs.readFile(path.join(dir, 'README.md'), 'utf8').catch(() => null);
        if (readme) detail.readme = readme.slice(0, 30_000);
      }
    }
  }
  detailCache.set(id, detail);
  return detail;
}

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

// --- AI pipeline helper ---
// The user describes what they want; one headless claude call proposes hooks,
// plugins/mods and skills. Everything is validated against the real catalogs and
// the hook schema here, and nothing is applied: the UI applies each step through
// the same confirm flows as manual changes (diff for hooks, confirm for installs).

const HOOK_EVENTS = [
  'SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PermissionRequest', 'PostToolUse',
  'Notification', 'SubagentStop', 'Stop', 'PreCompact', 'SessionEnd',
];

function relevantPlugins(list, request, limit) {
  const words = request.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
  const scored = list.map((p) => {
    const hay = `${p.name} ${p.description}`.toLowerCase();
    return { p, score: words.reduce((n, w) => n + (hay.includes(w) ? 1 : 0), 0) };
  });
  const matched = scored.filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || b.p.installCount - a.p.installCount)
    .slice(0, limit)
    .map((x) => x.p);
  const popular = [...list].sort((a, b) => b.installCount - a.installCount).slice(0, 40);
  return [...new Map([...matched, ...popular].map((p) => [p.id, p])).values()];
}

// Keep only actions that name real things exactly; the model's output is never trusted.
export function validateAdvisorActions(raw, { inv, plugins, skills, settingsHooks, disablable }) {
  const pluginById = new Map(plugins.map((p) => [p.id, p]));
  const skillById = new Map(skills.map((sk) => [sk.id, sk]));
  const disablableById = new Map(disablable.map((p) => [p.id, p]));
  const stageIds = new Set((inv.stages || []).map((st) => st.id));
  const actions = [];
  for (const a of Array.isArray(raw) ? raw : []) {
    const why = String(a?.why || '').slice(0, 300);
    if (a?.type === 'hook' && HOOK_EVENTS.includes(a.event) && typeof a.command === 'string' && a.command.trim()) {
      const timeout = Number.isInteger(a.timeout) && a.timeout > 0 && a.timeout <= 600 ? a.timeout : null;
      actions.push({ type: 'hook', event: a.event, matcher: typeof a.matcher === 'string' && a.matcher.trim() ? a.matcher.trim() : null, command: a.command.trim(), timeout, why });
    } else if (a?.type === 'remove-hook') {
      // must name a real settings.json hook exactly
      const h = settingsHooks.find((x) => x.event === a.event && (x.matcher ?? null) === (a.matcher ?? null) && x.command === a.command);
      if (h) actions.push({ type: 'remove-hook', event: h.event, matcher: h.matcher, command: h.command, why });
    } else if (a?.type === 'plugin' && pluginById.has(a.id)) {
      const p = pluginById.get(a.id);
      actions.push({ type: 'plugin', id: p.id, name: p.name, description: p.description, why });
    } else if (a?.type === 'disable-plugin' && disablableById.has(a.id)) {
      const p = disablableById.get(a.id);
      actions.push({ type: 'disable-plugin', id: p.id, name: p.name, description: p.description || '', why });
    } else if (a?.type === 'skill' && skillById.has(a.id)) {
      const sk = skillById.get(a.id);
      actions.push({ type: 'skill', id: sk.id, name: sk.name, description: sk.description, why });
    } else if (a?.type === 'rule' && stageIds.has(a.stage) && typeof a.text === 'string') {
      const text = a.text.replace(/\s+/g, ' ').trim();
      const dup = (inv.instructions || []).some((r) => r.stage === a.stage && r.text === text);
      if (text && text.length <= 800 && !/<!--|-->/.test(text) && !dup) actions.push({ type: 'rule', stage: a.stage, text, why });
    } else if (a?.type === 'remove-rule') {
      const r = (inv.instructions || []).find((x) => x.stage === a.stage && x.text === a.text);
      if (r) actions.push({ type: 'remove-rule', stage: r.stage, text: r.text, why });
    }
    // anything else (unknown ids, bad events, hooks that don't exist) is dropped — never surfaced
  }
  // With a review loop installed or proposed, other Stop hooks must only fire on the final stop.
  if (inv.hooks.some(isReviewLoop) || actions.some((x) => x.type === 'hook' && isReviewLoop(x))) {
    for (const x of actions) {
      if (x.type === 'hook' && x.event === 'Stop' && !isReviewLoop(x) && !/stop_hook_active/.test(x.command)) {
        x.command = STOP_GUARD + x.command;
      }
    }
  }
  return actions;
}

// What the advisor (and the analyst) may propose: candidates to add, and the
// user's own things that may be removed or disabled.
export async function advisorContext(inv, skillsCatalog, userText) {
  const installedIds = new Set(inv.plugins.map((p) => p.id));
  const installedNames = new Set(inv.plugins.map((p) => p.name));
  const plugins = relevantPlugins((await loadAvailable()).filter((p) => !installedIds.has(p.id) && !installedNames.has(p.name)), userText, 80);
  const skills = skillsCatalog.filter((s) => !s.installed);
  const settingsHooks = inv.hooks.filter((h) => h.source === 'settings');
  // The plugin behind the active theme ("custom:<plugin>:<theme>") is in use — never offer to disable it.
  const themePlugin = /^custom:([^:]+):/.exec(inv.settings.theme || '')?.[1];
  const disablable = inv.plugins.filter((p) => p.enabled && p.installed && !p.readOnly && p.name !== themePlugin);
  // Every active skill, including those shipped inside plugins (inv.skills has only personal + claude.ai).
  const activeSkills = (await listSkills()).filter((sk) => sk.enabled && sk.file).map((sk) => sk.name);
  return { inv, plugins, skills, settingsHooks, disablable, activeSkills };
}

export function currentSetup({ inv, activeSkills }) {
  return `<current_setup>\n${[
    `settings: model=${inv.settings.model || 'default'}, theme=${inv.settings.theme || 'default'}${inv.settings.outputStyle ? `, outputStyle=${inv.settings.outputStyle}` : ''}`,
    ...inv.hooks.map((h) => `hook ${h.event}${h.matcher ? `(${h.matcher})` : ''}: ${h.command} [${h.source}]`),
    ...inv.plugins.filter((p) => p.enabled).map((p) => `${p.kind || 'plugin'} ${p.id}: ${(p.description || '').slice(0, 90)}`),
    `skills (all active, incl. plugin skills): ${[...new Set(activeSkills)].join(', ')}`,
    ...inv.mcpServers.map((m) => `mcp ${m.name}`),
  ].join('\n')}\n</current_setup>`;
}

// Prompt pieces shared by the advisor and the analyst.
export const ACTION_GUIDE = [
  'Action types:',
  `- "hook": add a command hook. event is one of ${HOOK_EVENTS.join(', ')}. matcher is a tool-name regex (only for PreToolUse/PostToolUse/PermissionRequest; null otherwise). command is a shell command that receives the event JSON on stdin; for PreToolUse, exit code 2 blocks the tool and stderr is shown to Claude. Short, portable (jq is fine), never destructive.`,
  '- "remove-hook": remove one of the removable_hooks exactly as listed (event, matcher, command).',
  '- "plugin": install a plugin/mod from plugin_candidates (id exactly).',
  '- "disable-plugin": disable one of disablable_plugins (id exactly).',
  '- "skill": install a skill from skill_candidates (id exactly).',
  '- "rule": add a rule to a stage: {"stage": "<stage id>", "text": "<one imperative sentence, under 300 chars>"}. Name concrete skills/tools when relevant.',
  '- "remove-rule": remove one of current_rules exactly as listed.',
].join('\n');

export function candidateBlocks({ inv, plugins, skills, settingsHooks, disablable }) {
  return [
    `<current_rules>\n${(inv.instructions || []).map((r) => JSON.stringify(r)).join('\n') || '(none)'}\n</current_rules>`,
    `<rule_templates>\n${INSTRUCTION_TEMPLATES.map((t) => `${t.stage}: ${t.text}`).join('\n')}\n</rule_templates>`,
    `<removable_hooks>\n${settingsHooks.map((h) => JSON.stringify({ event: h.event, matcher: h.matcher, command: h.command })).join('\n') || '(none)'}\n</removable_hooks>`,
    `<disablable_plugins>\n${disablable.map((p) => p.id).join('\n') || '(none)'}\n</disablable_plugins>`,
    `<hook_templates>\n${HOOK_TEMPLATES.map((t) => `${t.event}${t.matcher ? `(${t.matcher})` : ''}: ${t.title} — ${t.command}`).join('\n')}\n</hook_templates>`,
    `<plugin_candidates>\n${plugins.map((p) => `${p.id}: ${p.description.slice(0, 140)}`).join('\n')}\n</plugin_candidates>`,
    `<skill_candidates>\n${skills.map((sk) => `${sk.id}: ${sk.description.slice(0, 140)}`).join('\n')}\n</skill_candidates>`,
  ].join('\n');
}

const MAX_TURNS = 16;

// messages: [{ role: 'user' | 'assistant', text }] — the whole conversation so far.
// The setup is re-read every turn, so steps the user applied are already reflected.
export async function assistPipeline(inv, skillsCatalog, messages, model = 'haiku') {
  if (!Array.isArray(messages) || !messages.length || messages.at(-1)?.role !== 'user') {
    throw Object.assign(new Error('Describe what you want'), { status: 400 });
  }
  if (!['haiku', 'sonnet', 'opus'].includes(model)) throw Object.assign(new Error('Invalid model'), { status: 400 });
  const convo = messages.slice(-MAX_TURNS)
    .filter((m) => (m.role === 'user' || m.role === 'assistant') && typeof m.text === 'string' && m.text.trim())
    .map((m) => ({ role: m.role, text: m.text.trim().slice(0, 2000) }));
  const userText = convo.filter((m) => m.role === 'user').map((m) => m.text).join(' ');

  const ctx = await advisorContext(inv, skillsCatalog, userText);

  const prompt = [
    'You are a Claude Code setup advisor in a back-and-forth conversation with one developer. Together you are designing the best Claude Code session pipeline for how they work.',
    `The pipeline has these stages, in order: ${(inv.stages || []).map((st) => `${st.id} (${st.title}${st.events.length ? `: events ${st.events.join(', ')}` : ': rules only'})`).join('; ')}.`,
    'Each stage is made real by hooks (on its events — Claude Code runs them) and/or rules (instructions written to ~/.claude/CLAUDE.md, which Claude Code loads into every session). Behaviours like clarifying first, working token-efficiently, looping until reviewed or asking before installing are rules; deterministic enforcement or context injection are hooks (a UserPromptSubmit hook prints text that is added to the prompt; a Stop hook printing {"decision":"block","reason":"..."} makes Claude continue — always guard Stop hooks with stop_hook_active so they block at most once). Skills, plugins and MCP servers supply the capabilities stages use.',
    'Each turn: reply conversationally and briefly (2-5 sentences). If their goal is unclear, ask at most 2 focused questions instead of guessing — return no actions until you know enough. When you do know enough, return the COMPLETE current plan (it replaces any earlier plan), and keep refining it as they push back.',
    'Prefer fewer, high-value changes. Point out redundancy or conflicts in their current setup and propose removals when they improve it. Never re-propose something already in current_setup.',
    'Never disable a plugin that provides something in active use (e.g. the theme named in settings, or a plugin they said they want to keep).',
    ACTION_GUIDE,
    currentSetup(ctx),
    candidateBlocks(ctx),
    `<conversation>\n${convo.map((m) => `${m.role === 'user' ? 'Developer' : 'You'}: ${m.text}`).join('\n\n')}\n</conversation>`,
    'Reply with ONLY JSON:',
    '{"reply": "<your message to the developer>", "actions": [{"type": "hook", "event": "...", "matcher": null, "command": "...", "timeout": null, "why": "<short>"}, {"type": "remove-hook", "event": "...", "matcher": null, "command": "...", "why": "<short>"}, {"type": "plugin", "id": "...", "why": "<short>"}, {"type": "disable-plugin", "id": "...", "why": "<short>"}, {"type": "skill", "id": "...", "why": "<short>"}, {"type": "rule", "stage": "...", "text": "...", "why": "<short>"}, {"type": "remove-rule", "stage": "...", "text": "...", "why": "<short>"}]}',
  ].join('\n');

  const parsed = extractJsonObject(await runClaude(prompt, model)) || {};
  const actions = validateAdvisorActions(parsed.actions, ctx);
  return { reply: String(parsed.reply || parsed.summary || '').slice(0, 2000), actions };
}
