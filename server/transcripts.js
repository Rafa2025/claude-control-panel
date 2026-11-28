import fs from 'node:fs/promises';
import path from 'node:path';
import { CLAUDE_DIR } from './paths.js';

// Read-only facts mined from Claude Code session transcripts
// (~/.claude/projects/<project>/<session-id>.jsonl): skill usage counts and the
// projects worked on recently. Works the same natively and in a container.
const PROJECTS_DIR = path.join(CLAUDE_DIR, 'projects');
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PROJECTS_WINDOW = 7 * 24 * 60 * 60 * 1000;
const USAGE_WINDOW = 30 * 24 * 60 * 60 * 1000;

async function listTranscripts(maxAgeMs) {
  const cutoff = Date.now() - maxAgeMs;
  let subdirs;
  try {
    subdirs = await fs.readdir(PROJECTS_DIR);
  } catch {
    return [];
  }
  const out = [];
  for (const sub of subdirs) {
    let names;
    try {
      names = await fs.readdir(path.join(PROJECTS_DIR, sub));
    } catch {
      continue;
    }
    for (const name of names) {
      if (!name.endsWith('.jsonl') || !UUID_RE.test(name.slice(0, -6))) continue;
      const file = path.join(PROJECTS_DIR, sub, name);
      const stat = await fs.stat(file).catch(() => null);
      if (stat?.isFile() && stat.mtimeMs >= cutoff) {
        out.push({ id: name.slice(0, -6), file, mtimeMs: stat.mtimeMs, size: stat.size });
      }
    }
  }
  return out.sort((a, b) => b.mtimeMs - a.mtimeMs);
}

async function readHead(file, length) {
  const fh = await fs.open(file, 'r');
  try {
    const buf = Buffer.alloc(length);
    const { bytesRead } = await fh.read(buf, 0, length, 0);
    return buf.subarray(0, bytesRead).toString('utf8');
  } finally {
    await fh.close();
  }
}

// Folder names of projects with a session in the last week (newest first).
export async function recentProjects(limit = 15) {
  const names = [];
  for (const t of (await listTranscripts(PROJECTS_WINDOW)).slice(0, 60)) {
    const head = await readHead(t.file, 64 * 1024).catch(() => '');
    const m = head.match(/"cwd":"((?:[^"\\]|\\.)*)"/);
    const name = m && path.basename(JSON.parse(`"${m[1]}"`));
    if (name && !names.includes(name)) names.push(name);
    if (names.length >= limit) break;
  }
  return names;
}

// Skill usage = Skill tool calls in transcripts from the last 30 days.
let usageCache = { at: 0, map: {} };

export async function getSkillUsage() {
  if (Date.now() - usageCache.at < 5 * 60_000) return usageCache.map;
  const map = {};
  for (const t of await listTranscripts(USAGE_WINDOW)) {
    let text;
    try {
      text = await fs.readFile(t.file, 'utf8');
    } catch {
      continue;
    }
    if (!text.includes('"name":"Skill"')) continue;
    for (const line of text.split('\n')) {
      if (!line.includes('"name":"Skill"')) continue;
      let d;
      try { d = JSON.parse(line); } catch { continue; }
      const content = d.message?.content;
      if (!Array.isArray(content)) continue;
      for (const b of content) {
        const skill = b.type === 'tool_use' && b.name === 'Skill' && b.input?.skill;
        if (typeof skill === 'string') map[skill] = (map[skill] || 0) + 1;
      }
    }
  }
  usageCache = { at: Date.now(), map };
  return map;
}
