import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { CLAUDE_DIR } from './paths.js';
import { SKILLS_DIR } from './skills.js';

// Read-only health checks over the user-level setup. Each finding says what is
// wrong and how to fix it; nothing here changes any file.

function expandHome(p) {
  return p
    .replace(/^["']|["']$/g, '')
    .replace(/^~(?=\/|$)/, os.homedir())
    .replace(/^\$\{?HOME\}?(?=\/|$)/, os.homedir());
}

// Path-looking tokens in a hook command: /abs, ~/x, $HOME/x, ${HOME}/x.
function pathTokens(command) {
  return command
    .split(/\s+/)
    .map((t) => t.replace(/^["']|["']$/g, ''))
    .filter((t) => /^(\/|~\/|\$\{?HOME\}?\/)/.test(t));
}

async function checkHooks(hooks) {
  const out = [];
  for (const h of hooks) {
    if (h.source !== 'settings' || h.type !== 'command' || !h.command) continue;
    const tokens = pathTokens(h.command);
    for (const [i, raw] of tokens.entries()) {
      const p = expandHome(raw);
      const exists = await fs.stat(p).then(() => true).catch(() => false);
      if (!exists) {
        out.push({
          level: 'error',
          area: 'hooks',
          message: `${h.event} hook points to a missing file: ${raw}`,
          fix: 'Restore the script or remove the hook from the pipeline diagram.',
        });
        continue;
      }
      // The command itself (first token) must be executable to run directly.
      const isCommand = i === 0 && h.command.trim().replace(/^["']/, '').startsWith(raw);
      if (isCommand && !(await fs.access(p, constants.X_OK).then(() => true).catch(() => false))) {
        out.push({
          level: 'error',
          area: 'hooks',
          message: `${h.event} hook script is not executable: ${raw}`,
          fix: `chmod +x ${raw}`,
        });
      }
    }
  }
  return out;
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
    if (name.startsWith('.')) continue;
    const p = path.join(SKILLS_DIR, name);
    const lst = await fs.lstat(p).catch(() => null);
    if (!lst) continue;
    const st = await fs.stat(p).catch(() => null);
    if (lst.isSymbolicLink() && !st) {
      out.push({
        level: 'error',
        area: 'skills',
        message: `Skill "${name}" is a broken symlink → ${await fs.readlink(p).catch(() => '?')}`,
        fix: 'Delete the link or reinstall what it pointed to.',
      });
      continue;
    }
    if (st?.isDirectory()) {
      const files = await fs.readdir(p).catch(() => []);
      if (!files.includes('SKILL.md')) {
        out.push({
          level: 'warn',
          area: 'skills',
          message: `Folder "${name}" in ~/.claude/skills has no SKILL.md, so Claude Code won't load it as a skill`,
          fix: 'Add a SKILL.md or move the folder out of ~/.claude/skills.',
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
        message: `${p.id} is enabled in settings.json but not installed`,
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
      message: `${names.length} MCP server${names.length > 1 ? 's were' : ' was'} last seen needing authentication: ${names.join(', ')}`,
      fix: 'Authorize them with /mcp in a Claude Code session, or disable the ones you do not use.',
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
      message: `~/.claude/settings.json is not valid JSON: ${err.message}`,
      fix: 'Fix the syntax by hand — Claude Code ignores the whole file until then.',
    }];
  }
}

const ORDER = { error: 0, warn: 1, info: 2 };

export async function runChecks(inv) {
  const results = (await Promise.all([
    checkSettingsJson(),
    checkHooks(inv.hooks),
    checkSkillDirs(),
    Promise.resolve(checkPlugins(inv)),
    checkMcpAuth(),
  ])).flat();
  return results.sort((a, b) => ORDER[a.level] - ORDER[b.level]);
}
