import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const pexecFile = promisify(execFile);

// Always-on context cost: what every session pays before the first prompt.
// Plugins use the CLI's own projection (`claude plugin details`); everything
// else is a chars/4 estimate of the text Claude Code loads up front.

const estimate = (text) => Math.ceil(String(text || '').length / 4);
const pluginCache = new Map(); // `${id}@${version}` → tokens | null

async function pluginTokens(p) {
  const key = `${p.id}@${p.version}`;
  if (pluginCache.has(key)) return pluginCache.get(key);
  let tokens = null;
  try {
    // App-installed plugins aren't in the CLI's registry; point it at the folder.
    const args = p.source === 'claude-app'
      ? ['--plugin-dir', p.installPath, 'plugin', 'details', p.name]
      : ['plugin', 'details', p.id];
    const { stdout } = await pexecFile('claude', args, { timeout: 30_000 });
    const m = stdout.match(/Always-on:\s*~?([\d.,]+)\s*(k)?\s*tok/i);
    if (m) tokens = Math.round(parseFloat(m[1].replace(/,/g, '')) * (m[2] ? 1000 : 1));
  } catch { /* leave null: shown as "not measured" */ }
  pluginCache.set(key, tokens);
  return tokens;
}

// Run at most `n` CLI calls at once.
async function mapLimit(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await fn(items[idx]);
    }
  }));
  return out;
}

export async function getContextCost(inv) {
  const items = [];
  if (inv.claudeMd) {
    items.push({ kind: 'CLAUDE.md', name: '~/.claude/CLAUDE.md', tokens: Math.ceil(inv.claudeMd.bytes / 4), method: 'estimate' });
  }
  for (const s of inv.skills.filter((x) => x.enabled)) {
    items.push({ kind: 'skill', name: s.name, tokens: estimate(`${s.name}: ${s.description}`) + 10, method: 'estimate' });
  }
  for (const a of inv.agents.filter((x) => x.source === 'user')) {
    items.push({ kind: 'subagent', name: a.name, tokens: estimate(`${a.name}: ${a.description}`) + 10, method: 'estimate' });
  }
  for (const c of inv.commands.filter((x) => x.source === 'user')) {
    items.push({ kind: 'command', name: c.name, tokens: estimate(`${c.name}: ${c.description}`) + 5, method: 'estimate' });
  }
  const plugins = inv.plugins.filter((p) => p.enabled && p.installed);
  const pluginCosts = await mapLimit(plugins, 4, pluginTokens);
  plugins.forEach((p, i) => {
    items.push({ kind: p.kind, name: p.name, tokens: pluginCosts[i], method: 'claude plugin details' });
  });
  for (const m of inv.mcpServers.filter((x) => x.source === 'user')) {
    items.push({ kind: 'MCP server', name: m.name, tokens: null, method: 'not measured — tool schemas need a live connection' });
  }
  items.sort((a, b) => (b.tokens ?? -1) - (a.tokens ?? -1));
  return { total: items.reduce((n, it) => n + (it.tokens || 0), 0), items };
}
