import fs from 'node:fs/promises';
import path from 'node:path';
import { CLAUDE_DIR } from './paths.js';

// Claude Code persists each session's activity (messages, thinking, tool calls,
// results) as JSONL under ~/.claude/projects/<project>/<session-id>.jsonl.
// Everything here is read-only and works from the files alone, so it behaves
// the same natively and inside a container (no process-table access needed).
const PROJECTS_DIR = path.join(CLAUDE_DIR, 'projects');
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LIST_WINDOW = 24 * 60 * 60 * 1000;
const ACTIVE_WINDOW = 2 * 60 * 1000;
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

async function findTranscript(sessionId) {
  if (!UUID_RE.test(sessionId)) return null;
  let subdirs;
  try {
    subdirs = await fs.readdir(PROJECTS_DIR);
  } catch {
    return null;
  }
  for (const sub of subdirs) {
    const file = path.join(PROJECTS_DIR, sub, `${sessionId}.jsonl`);
    if (!path.resolve(file).startsWith(PROJECTS_DIR + path.sep)) continue;
    if (await fs.stat(file).then((s) => s.isFile()).catch(() => false)) return file;
  }
  return null;
}

async function readRange(file, start, length) {
  const fh = await fs.open(file, 'r');
  try {
    const buf = Buffer.alloc(length);
    const { bytesRead } = await fh.read(buf, 0, length, start);
    return buf.subarray(0, bytesRead).toString('utf8');
  } finally {
    await fh.close();
  }
}

async function tailBytes(file, maxBytes) {
  const { size } = await fs.stat(file);
  const start = Math.max(0, size - maxBytes);
  return readRange(file, start, size - start);
}

function clip(s, n) {
  return String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
}

function parseLines(text) {
  const out = [];
  for (const line of text.split('\n')) {
    try { out.push(JSON.parse(line)); } catch { /* partial or corrupt line */ }
  }
  return out;
}

// First human prompt gives the session a readable title.
function firstPrompt(entries) {
  for (const d of entries) {
    if (d.type !== 'user' || !d.message) continue;
    const c = d.message.content;
    const text = typeof c === 'string' ? c : Array.isArray(c) ? c.find((b) => b.type === 'text')?.text : null;
    if (text?.trim() && !text.startsWith('<')) return clip(text, 120);
  }
  return null;
}

export async function listSessions() {
  const transcripts = (await listTranscripts(LIST_WINDOW)).slice(0, 40);
  const now = Date.now();
  return Promise.all(transcripts.map(async (t) => {
    const head = parseLines(await readRange(t.file, 0, 64 * 1024).catch(() => ''));
    const cwd = head.find((d) => d.cwd)?.cwd ?? null;
    return {
      id: t.id,
      title: firstPrompt(head) || '(no prompt yet)',
      cwd,
      project: cwd ? path.basename(cwd) : null,
      updatedAt: t.mtimeMs,
      sizeKb: Math.round(t.size / 1024),
      status: now - t.mtimeMs < ACTIVE_WINDOW ? 'active' : 'idle',
    };
  }));
}

function summarizeToolInput(input) {
  if (!input || typeof input !== 'object') return '';
  const first = input.command ?? input.file_path ?? input.path ?? input.pattern ??
    input.query ?? input.url ?? input.skill ?? input.description ?? input.prompt;
  const s = typeof first === 'string' ? first : JSON.stringify(input);
  return s.replace(/\s+/g, ' ').slice(0, 160);
}

// Parse the transcript tail into a compact, human-readable activity feed.
function renderActivity(text, limit = 40) {
  const events = [];
  for (const d of parseLines(text)) {
    const ts = d.timestamp ? new Date(d.timestamp).toLocaleTimeString() : '';
    const msg = d.message;
    if (!msg || typeof msg !== 'object') continue;
    const content = msg.content;
    if (typeof content === 'string' && d.type === 'user') {
      if (content.trim()) events.push(`${ts}  👤 you: ${clip(content, 200)}`);
      continue;
    }
    if (!Array.isArray(content)) continue;
    for (const b of content) {
      if (b.type === 'thinking' && b.thinking?.trim()) {
        events.push(`${ts}  💭 thinking: ${clip(b.thinking, 220)}`);
      } else if (b.type === 'text' && b.text?.trim()) {
        const who = d.type === 'assistant' ? '🗨  claude' : '👤 you';
        events.push(`${ts}  ${who}: ${clip(b.text, 240)}`);
      } else if (b.type === 'tool_use') {
        events.push(`${ts}  🔧 ${b.name}(${summarizeToolInput(b.input)})`);
      } else if (b.type === 'tool_result') {
        const c = b.content;
        const s = typeof c === 'string' ? c : Array.isArray(c)
          ? c.map((x) => x?.text ?? '').join(' ') : JSON.stringify(c);
        if (s.trim()) events.push(`${ts}     ↳ ${clip(s, 160)}`);
      }
    }
  }
  return events.slice(-limit);
}

export async function getSessionActivity(sessionId) {
  const file = await findTranscript(sessionId);
  if (!file) throw Object.assign(new Error('Session not found'), { status: 404 });
  const events = renderActivity(await tailBytes(file, 128 * 1024));
  return { id: sessionId, events };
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
