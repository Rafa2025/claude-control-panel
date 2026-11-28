import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import readline from 'node:readline';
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
// Transcripts are large (tens of MB) and mostly append-only, so each file is
// streamed line by line and its counts cached by size + mtime: only new or
// changed transcripts are re-read.
const fileCounts = new Map(); // file -> { size, mtimeMs, counts }

async function countSkillCalls(file) {
  const counts = {};
  const rl = readline.createInterface({ input: createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line.includes('"name":"Skill"')) continue;
    let d;
    try { d = JSON.parse(line); } catch { continue; }
    const content = d.message?.content;
    if (!Array.isArray(content)) continue;
    for (const b of content) {
      const skill = b.type === 'tool_use' && b.name === 'Skill' && b.input?.skill;
      if (typeof skill === 'string') counts[skill] = (counts[skill] || 0) + 1;
    }
  }
  return counts;
}

export async function getSkillUsage() {
  const map = {};
  const seen = new Set();
  for (const t of await listTranscripts(USAGE_WINDOW)) {
    seen.add(t.file);
    let cached = fileCounts.get(t.file);
    if (!cached || cached.size !== t.size || cached.mtimeMs !== t.mtimeMs) {
      try {
        cached = { size: t.size, mtimeMs: t.mtimeMs, counts: await countSkillCalls(t.file) };
        fileCounts.set(t.file, cached);
      } catch {
        continue; // unreadable transcript
      }
    }
    for (const [skill, n] of Object.entries(cached.counts)) map[skill] = (map[skill] || 0) + n;
  }
  for (const file of fileCounts.keys()) if (!seen.has(file)) fileCounts.delete(file); // aged out
  return map;
}

// --- evidence for the pipeline analyst: how the pipeline actually behaves ---
// Per transcript: prompts, tool and skill calls, hook blocks/errors, and prompts
// that read like corrections (the user redirecting Claude). Cached like skill usage.
const EVIDENCE_WINDOW = 14 * 24 * 60 * 60 * 1000;
const EVIDENCE_FILES = 60;
const CORRECTION = /^(no\b|nope|don'?t|do not|stop\b|wrong|actually\b|instead\b|why (did|are|is) you|that'?s not|not what|you (forgot|missed|didn'?t)|again\b|undo|revert|please (don'?t|stop))/i;
const evidenceCache = new Map(); // file -> { size, mtimeMs, ev }

const promptText = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.filter((b) => b.type === 'text').map((b) => b.text).join(' ') : '');

export async function scanTranscriptEvidence(file) {
  const ev = { project: null, prompts: 0, tools: {}, skills: {}, hooks: {}, corrections: [] };
  const rl = readline.createInterface({ input: createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line.startsWith('{')) continue;
    let d;
    try { d = JSON.parse(line); } catch { continue; }
    if (d.isSidechain) continue;
    if (!ev.project && typeof d.cwd === 'string') ev.project = path.basename(d.cwd);
    const content = d.message?.content;
    if (d.type === 'user' && !d.isMeta) {
      if (Array.isArray(content) && content.length && content.every((b) => b.type === 'tool_result')) continue;
      const text = promptText(content).trim();
      if (!text || text.startsWith('<')) continue; // command/system wrappers
      ev.prompts++;
      if (CORRECTION.test(text) && ev.corrections.length < 8) ev.corrections.push(text.slice(0, 220));
    } else if (d.type === 'assistant' && Array.isArray(content)) {
      for (const b of content) {
        if (b.type !== 'tool_use') continue;
        ev.tools[b.name] = (ev.tools[b.name] || 0) + 1;
        if (b.name === 'Skill' && typeof b.input?.skill === 'string') ev.skills[b.input.skill] = (ev.skills[b.input.skill] || 0) + 1;
      }
    } else if (d.type === 'attachment' && typeof d.attachment?.type === 'string' && d.attachment.type.startsWith('hook_')) {
      const a = d.attachment;
      const cmd = a.blockingError?.command || a.command || '';
      const key = `${a.type} · ${a.hookEvent || a.hookName || '?'} · ${cmd.slice(0, 90)}`;
      ev.hooks[key] = (ev.hooks[key] || 0) + 1;
    }
  }
  return ev;
}

const add = (into, from) => { for (const [k, n] of Object.entries(from)) into[k] = (into[k] || 0) + n; };
const top = (obj, n) => Object.entries(obj).sort((a, b) => b[1] - a[1]).slice(0, n);

export async function getPipelineEvidence() {
  const files = (await listTranscripts(EVIDENCE_WINDOW)).slice(0, EVIDENCE_FILES);
  const total = { sessions: 0, prompts: 0, tools: {}, skills: {}, hooks: {}, projects: {}, corrections: [] };
  for (const t of files) {
    let cached = evidenceCache.get(t.file);
    if (!cached || cached.size !== t.size || cached.mtimeMs !== t.mtimeMs) {
      try {
        cached = { size: t.size, mtimeMs: t.mtimeMs, ev: await scanTranscriptEvidence(t.file) };
        evidenceCache.set(t.file, cached);
      } catch {
        continue;
      }
    }
    const { ev } = cached;
    if (!ev.prompts) continue;
    total.sessions++;
    total.prompts += ev.prompts;
    add(total.tools, ev.tools);
    add(total.skills, ev.skills);
    add(total.hooks, ev.hooks);
    if (ev.project) total.projects[ev.project] = (total.projects[ev.project] || 0) + 1;
    for (const c of ev.corrections) if (total.corrections.length < 30) total.corrections.push(c);
  }
  return {
    windowDays: EVIDENCE_WINDOW / 86_400_000,
    sessions: total.sessions,
    prompts: total.prompts,
    tools: top(total.tools, 20),
    skills: top(total.skills, 20),
    hooks: top(total.hooks, 15),
    projects: top(total.projects, 10),
    corrections: total.corrections,
  };
}
