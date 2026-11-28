import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { CLAUDE_DIR } from './paths.js';
import { SKILLS_DIR, SYNCED_DIRNAME } from './skills.js';
import { isReviewLoop, STOP_GUARD } from './recommend.js';

// Read-only health checks over the user-level setup. Each finding says what is
// wrong and how to fix it; nothing here changes any file.

function expandHome(p) {
  return p
    .replace(/^["']|["']$/g, '')
    .replace(/^~(?=\/|$)/, os.homedir())
    .replace(/^\$\{?HOME\}?(?=\/|$)/, os.homedir());
}

const isPath = (t) => /^(\/|~\/|\$\{?HOME\}?\/)/.test(t);
const INTERPRETERS = new Set(['bash', 'sh', 'zsh', 'python', 'python3', 'node', 'bun', 'deno', 'ruby', 'perl']);

// The script a hook runs: its first word, or the word after an interpreter
// ("python3 ~/x.py"). Only that must exist — other paths in the command are
// often outputs the hook creates (">> $HOME/log.jsonl", "mkdir -p $HOME/dir").
function hookScript(command) {
  const words = command.trim().split(/\s+/).map((t) => t.replace(/^["']|["']$/g, ''));
  if (isPath(words[0])) return { raw: words[0], direct: true };
  if (INTERPRETERS.has(words[0].split('/').pop()) && words[1] && isPath(words[1])) return { raw: words[1], direct: false };
  return null;
}

async function checkHooks(hooks) {
  const out = [];
  for (const h of hooks) {
    if (h.source !== 'settings' || h.type !== 'command' || !h.command) continue;
    const script = hookScript(h.command);
    if (!script) continue; // inline command — nothing on disk to check
    const p = expandHome(script.raw);
    if (!(await fs.stat(p).then(() => true).catch(() => false))) {
      out.push({
        level: 'error',
        area: 'hooks',
        message: `${h.event} hook: ${script.raw} is missing`,
        fix: 'Restore the script or remove the hook from the pipeline diagram.',
      });
      continue;
    }
    // Run directly (not via an interpreter), it must be executable.
    if (script.direct && !(await fs.access(p, constants.X_OK).then(() => true).catch(() => false))) {
      out.push({
        level: 'error',
        area: 'hooks',
        message: `${h.event} hook: ${script.raw} is not executable`,
        fix: `chmod +x ${script.raw}`,
      });
    }
  }
  return out;
}

// With a review loop, Stop fires twice per reply; an unguarded Stop hook runs twice.
function checkStopHooks(hooks) {
  if (!hooks.some(isReviewLoop)) return [];
  return hooks
    .filter((h) => h.event === 'Stop' && !isReviewLoop(h) && !/stop_hook_active/.test(h.command || ''))
    .map((h) => ({
      level: 'warn',
      area: 'hooks',
      message: `Stop hook runs twice per reply because of the review loop: ${(h.command || '').slice(0, 60)}`,
      fix: h.source === 'settings'
        ? `To run it only on the final stop, start its command with: ${STOP_GUARD.trim()}`
        : `It comes from ${h.source}; disable it or remove the review loop if running twice matters.`,
    }));
}

// The original review loop blocked after every reply, chat answers included.
function checkReviewLoopVersion(hooks) {
  return hooks
    .filter((h) => isReviewLoop(h) && h.source === 'settings' && !/transcript_path/.test(h.command || ''))
    .map(() => ({
      level: 'info',
      area: 'hooks',
      message: 'Your review loop also blocks after chat-only replies (one wasted turn each)',
      fix: 'In the Pipeline, remove the Review loop Stop hook and add it again from the template — the new one only blocks after turns that edited files or ran commands.',
    }));
}

async function checkSkillDirs() {
  const out = [];
  let names = [];
  try {
    names = await fs.readdir(SKILLS_DIR);
  } catch {
    return out;
  }
  for (const name of names) {
    if (name.startsWith('.') || name === SYNCED_DIRNAME) continue;
    const p = path.join(SKILLS_DIR, name);
    const lst = await fs.lstat(p).catch(() => null);
    if (!lst) continue;
    const st = await fs.stat(p).catch(() => null);
    if (lst.isSymbolicLink() && !st) {
      out.push({
        level: 'error',
        area: 'skills',
        message: `Skill "${name}": broken link`,
        fix: `Points to ${await fs.readlink(p).catch(() => '?')}. Delete the link or reinstall what it pointed to.`,
      });
      continue;
    }
    if (st?.isDirectory()) {
      const files = await fs.readdir(p).catch(() => []);
      if (!files.includes('SKILL.md')) {
        out.push({
          level: 'warn',
          area: 'skills',
          message: `Skill folder "${name}" has no SKILL.md`,
          fix: 'Claude Code ignores it. Add a SKILL.md or move the folder out of ~/.claude/skills.',
        });
      }
    }
  }
  return out;
}

function checkPlugins(inv) {
  const out = [];
  for (const p of inv.plugins) {
    if (p.enabled && !p.installed) {
      out.push({
        level: 'warn',
        area: 'plugins',
        message: `${p.id}: enabled but not installed`,
        fix: `claude plugin install ${p.id}  — or remove it from enabledPlugins.`,
      });
    }
  }
  return out;
}

async function checkMcpAuth() {
  try {
    const cache = JSON.parse(await fs.readFile(path.join(CLAUDE_DIR, 'mcp-needs-auth-cache.json'), 'utf8'));
    const names = Object.keys(cache);
    if (names.length === 0) return [];
    return [{
      level: 'info',
      area: 'mcp',
      message: `${names.length} MCP server${names.length > 1 ? 's' : ''} need${names.length > 1 ? '' : 's'} auth`,
      fix: `${names.join(', ')}\nAuthorize with /mcp in a Claude Code session, or disable the ones you do not use.`,
    }];
  } catch {
    return [];
  }
}

async function checkSettingsJson() {
  try {
    JSON.parse(await fs.readFile(path.join(CLAUDE_DIR, 'settings.json'), 'utf8'));
    return [];
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    return [{
      level: 'error',
      area: 'settings',
      message: 'settings.json is not valid JSON',
      fix: `${err.message}\nClaude Code ignores the whole file until it is fixed.`,
    }];
  }
}

const ORDER = { error: 0, warn: 1, info: 2 };

export { hookScript, checkStopHooks, checkReviewLoopVersion };

export async function runChecks(inv) {
  const results = (await Promise.all([
    checkSettingsJson(),
    checkHooks(inv.hooks),
    Promise.resolve(checkStopHooks(inv.hooks)),
    Promise.resolve(checkReviewLoopVersion(inv.hooks)),
    checkSkillDirs(),
    Promise.resolve(checkPlugins(inv)),
    checkMcpAuth(),
  ])).flat();
  return results.sort((a, b) => ORDER[a.level] - ORDER[b.level]);
}
