import fs from 'node:fs/promises';
import path from 'node:path';
import { CLAUDE_APP_DIR } from './paths.js';

// Plugins installed through the Claude desktop app (synced from claude.ai):
//   <app dir>/local-agent-mode-sessions/<account>/<org>/rpm/manifest.json
//   <app dir>/local-agent-mode-sessions/<account>/<org>/rpm/<plugin id>/
// Claude Code loads them, but the app owns them — read-only in the panel.

const SESSIONS_DIR = path.join(CLAUDE_APP_DIR, 'local-agent-mode-sessions');

async function dirs(p) {
  try {
    return (await fs.readdir(p, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name);
  } catch {
    return [];
  }
}

let cache = { at: 0, list: null };

export async function listAppPlugins() {
  if (cache.list && Date.now() - cache.at < 10_000) return cache.list;
  const out = [];
  for (const account of await dirs(SESSIONS_DIR)) {
    for (const org of await dirs(path.join(SESSIONS_DIR, account))) {
      const rpm = path.join(SESSIONS_DIR, account, org, 'rpm');
      let manifest;
      try {
        manifest = JSON.parse(await fs.readFile(path.join(rpm, 'manifest.json'), 'utf8'));
      } catch {
        continue;
      }
      for (const entry of manifest.plugins || []) {
        if (!/^[\w-]+$/.test(entry.id || '')) continue;
        const root = path.join(rpm, entry.id);
        let meta = {};
        try {
          meta = JSON.parse(await fs.readFile(path.join(root, '.claude-plugin', 'plugin.json'), 'utf8'));
        } catch {
          continue; // not downloaded yet
        }
        const name = meta.name || entry.displayName || entry.name;
        if (out.some((p) => p.name === name)) continue;
        out.push({
          id: `app:${name}`,
          name,
          root,
          marketplace: entry.marketplaceName || 'Claude app',
          version: meta.version || null,
        });
      }
    }
  }
  cache = { at: Date.now(), list: out };
  return out;
}
