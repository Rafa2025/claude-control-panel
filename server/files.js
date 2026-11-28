import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { SKILLS_DIR, DISABLED_DIR, listSkills } from './skills.js';
import { getInventory } from './inventory.js';

// Read-only file browsing for one setup item at a time. The client names an
// item (kind + id); the server resolves it to a folder or single file from the
// real inventory, so no client-supplied path can reach anything else.

const MAX_FILES = 400;
const MAX_BYTES = 512 * 1024;
const SKIP_DIRS = new Set(['node_modules', '.git']);

const notFound = (msg) => Object.assign(new Error(msg), { status: 404 });
const bad = (msg) => Object.assign(new Error(msg), { status: 400 });

function expandHome(p) {
  return p.replace(/^~(?=\/|$)/, os.homedir()).replace(/^\$\{?HOME\}?(?=\/|$)/, os.homedir());
}

// First existing script path in a hook command ($HOME/x.py, ~/x.sh, /abs/x).
async function hookScript(command, pluginRoot) {
  for (const raw of command.split(/\s+/).map((t) => t.replace(/^["']|["']$/g, ''))) {
    let p = null;
    if (/^\$\{?CLAUDE_PLUGIN_ROOT\}?\//.test(raw) && pluginRoot) {
      p = path.join(pluginRoot, raw.replace(/^\$\{?CLAUDE_PLUGIN_ROOT\}?\//, ''));
    } else if (/^(\/|~\/|\$\{?HOME\}?\/)/.test(raw)) {
      p = expandHome(raw);
    }
    if (p && (await fs.stat(p).then((s) => s.isFile()).catch(() => false))) return p;
  }
  return null;
}

// → { root, single }: a folder to browse, or one file (single = true).
async function resolveItem(kind, id) {
  if (typeof id !== 'string' || !id) throw bad('id is required');

  if (kind === 'skill' && (id.startsWith('synced:') || id.startsWith('plugin:'))) {
    // Resolved from the scanner's own results, never from the id text.
    const skill = (await listSkills()).find((s) => s.id === id && s.file);
    if (!skill) throw notFound('Skill not found');
    return { root: path.dirname(skill.file), single: false };
  }

  if (kind === 'skill') {
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(id)) throw bad('Invalid skill id');
    for (const base of [SKILLS_DIR, DISABLED_DIR]) {
      const dir = path.join(base, id);
      if (await fs.stat(dir).then((s) => s.isDirectory()).catch(() => false)) return { root: dir, single: false };
    }
    throw notFound('Skill folder not found');
  }

  const inv = await getInventory();
  const pluginRoot = (pid) => inv.plugins.find((p) => p.id === pid && p.installed)?.installPath || null;

  if (kind === 'plugin') {
    const root = pluginRoot(id);
    if (!root) throw notFound('Plugin is not installed');
    return { root, single: false };
  }

  if (kind === 'agent' || kind === 'command') {
    const list = kind === 'agent' ? inv.agents : inv.commands;
    const item = list.find((x) => `${x.source}|${x.name}` === id);
    if (!item?.file) throw notFound(`${kind} not found`);
    return { root: item.file, single: true };
  }

  if (kind === 'hook') {
    const hook = inv.hooks.find((h) => `${h.source}|${h.event}|${h.matcher ?? ''}|${h.command}` === id);
    if (!hook) throw notFound('Hook not found');
    const pid = hook.source.startsWith('plugin:') ? hook.source.slice('plugin:'.length) : null;
    const script = hook.command && (await hookScript(hook.command, pid && pluginRoot(pid)));
    if (script) return { root: script, single: true };
    // No script file (inline command): a plugin hook can still show its plugin.
    if (pid && pluginRoot(pid)) return { root: pluginRoot(pid), single: false };
    throw notFound('This hook is an inline command — there is no file to show');
  }

  throw bad('Unknown item kind');
}

async function walk(root, rel = '', out = []) {
  let entries;
  try {
    entries = await fs.readdir(path.join(root, rel), { withFileTypes: true });
  } catch {
    return out;
  }
  entries.sort((a, b) => (a.isDirectory() === b.isDirectory() ? a.name.localeCompare(b.name) : a.isDirectory() ? -1 : 1));
  for (const e of entries) {
    if (out.length >= MAX_FILES) break;
    const relPath = rel ? `${rel}/${e.name}` : e.name;
    const full = path.join(root, relPath);
    // Follow symlinks for type, but never descend outside the item's folder.
    const st = await fs.stat(full).catch(() => null);
    if (!st) continue;
    if (st.isDirectory()) {
      if (SKIP_DIRS.has(e.name)) continue;
      out.push({ path: relPath, dir: true });
      const real = await fs.realpath(full).catch(() => null);
      const realRoot = await fs.realpath(root);
      if (real && (real === realRoot || real.startsWith(realRoot + path.sep))) await walk(root, relPath, out);
    } else {
      out.push({ path: relPath, dir: false, size: st.size });
    }
  }
  return out;
}

export async function listItemFiles(kind, id) {
  const { root, single } = await resolveItem(kind, id);
  if (single) {
    const st = await fs.stat(root);
    return { root, files: [{ path: path.basename(root), dir: false, size: st.size }] };
  }
  const files = await walk(root);
  return { root, files, truncated: files.length >= MAX_FILES };
}

export async function readItemFile(kind, id, relPath) {
  const { root, single } = await resolveItem(kind, id);
  if (typeof relPath !== 'string' || !relPath) throw bad('path is required');
  let target;
  if (single) {
    if (relPath !== path.basename(root)) throw bad('Path outside this item');
    target = root;
  } else {
    target = path.resolve(root, relPath);
    // Both the literal path and its symlink-resolved target must stay inside the item.
    const realRoot = await fs.realpath(root);
    const realTarget = await fs.realpath(target).catch(() => null);
    const inside = (p, r) => p === r || p.startsWith(r + path.sep);
    if (!inside(target, path.resolve(root)) || !realTarget || !inside(realTarget, realRoot)) {
      throw bad('Path outside this item');
    }
  }
  const st = await fs.stat(target);
  if (!st.isFile()) throw bad('Not a file');
  const fh = await fs.open(target, 'r');
  try {
    const buf = Buffer.alloc(Math.min(st.size, MAX_BYTES));
    await fh.read(buf, 0, buf.length, 0);
    if (buf.includes(0)) return { path: relPath, size: st.size, binary: true };
    return { path: relPath, size: st.size, truncated: st.size > MAX_BYTES, content: buf.toString('utf8') };
  } finally {
    await fh.close();
  }
}
