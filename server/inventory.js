import fs from 'node:fs/promises';
import path from 'node:path';
import { CLAUDE_DIR, CLAUDE_JSON } from './paths.js';
import { listSkills, parseFrontmatter } from './skills.js';
import { listAppPlugins } from './appPlugins.js';
import { STAGES, readInstructions } from './config.js';

// Read-only snapshot of the user-level Claude Code setup. Values that can hold
// secrets (env, MCP env/headers) are reduced to key names before leaving here.

async function readJson(file) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch {
    return null;
  }
}

async function exists(p) {
  return fs.stat(p).then(() => true).catch(() => false);
}

async function listDir(dir) {
  try {
    return await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

// settings.json shape: { Event: [{ matcher, hooks: [{ type, command, timeout }] }] }
function flattenHooks(hooks, source) {
  const out = [];
  for (const [event, groups] of Object.entries(hooks || {})) {
    if (!Array.isArray(groups)) continue;
    for (const g of groups) {
      for (const h of g.hooks || []) {
        out.push({
          event,
          matcher: g.matcher ?? null,
          type: h.type ?? 'command',
          command: h.command ?? h.prompt ?? null,
          timeout: h.timeout ?? null,
          source,
        });
      }
    }
  }
  return out;
}

function mcpEntries(servers, source) {
  return Object.entries(servers || {}).map(([name, v]) => ({
    name,
    type: v.type || (v.url ? 'http' : 'stdio'),
    target: v.url || [v.command, ...(v.args || [])].filter(Boolean).join(' '),
    envKeys: Object.keys(v.env || {}),
    headerKeys: Object.keys(v.headers || {}),
    source,
  }));
}

async function markdownItems(dir, source) {
  const items = [];
  for (const e of await listDir(dir)) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      // commands can be namespaced in subfolders: commands/ns/foo.md → ns:foo
      for (const sub of await markdownItems(p, source)) items.push({ ...sub, name: `${e.name}:${sub.name}` });
      continue;
    }
    if (!e.name.endsWith('.md')) continue;
    const content = await fs.readFile(p, 'utf8').catch(() => '');
    const fm = parseFrontmatter(content);
    items.push({
      name: fm.name || e.name.slice(0, -3),
      description: fm.description || '',
      model: fm.model || null,
      file: p,
      source,
    });
  }
  return items;
}

async function countSkillDirs(dir) {
  let n = 0;
  for (const e of await listDir(dir)) {
    if (await exists(path.join(dir, e.name, 'SKILL.md'))) n++;
  }
  return n;
}

async function scanPlugin(id, installPath) {
  const manifest = (await readJson(path.join(installPath, '.claude-plugin', 'plugin.json'))) || {};
  const hooksJson = (await readJson(path.join(installPath, 'hooks', 'hooks.json'))) || {};
  const mcpJson = (await readJson(path.join(installPath, '.mcp.json'))) || {};
  const mcpServers = mcpEntries(mcpJson.mcpServers || mcpJson, `plugin:${id}`);
  const hooks = flattenHooks(hooksJson.hooks, `plugin:${id}`);
  const agents = await markdownItems(path.join(installPath, 'agents'), `plugin:${id}`);
  const commands = await markdownItems(path.join(installPath, 'commands'), `plugin:${id}`);
  const skills = await countSkillDirs(path.join(installPath, 'skills'));
  const themes = (await listDir(path.join(installPath, 'themes'))).length;
  // Mods register desktop-app UI modules through hooks.json "modules"; theme
  // packs ship a themes/ folder; everything else is a regular plugin.
  const kind = Array.isArray(hooksJson.modules) ? 'mod' : themes > 0 ? 'theme' : 'plugin';
  return {
    description: manifest.description || '',
    homepage: manifest.homepage || null,
    kind,
    hooks,
    mcpServers,
    agents,
    commands,
    components: {
      skills,
      agents: agents.length,
      commands: commands.length,
      hooks: hooks.length,
      modules: Array.isArray(hooksJson.modules) ? hooksJson.modules.length : 0,
      mcpServers: mcpServers.length,
      themes,
    },
  };
}

export async function getInventory() {
  const settings = (await readJson(path.join(CLAUDE_DIR, 'settings.json'))) || {};
  const claudeJson = (await readJson(CLAUDE_JSON)) || {};
  const installed = (await readJson(path.join(CLAUDE_DIR, 'plugins', 'installed_plugins.json')))?.plugins || {};
  const known = (await readJson(path.join(CLAUDE_DIR, 'plugins', 'known_marketplaces.json'))) || {};
  const enabledMap = settings.enabledPlugins || {};

  const pluginIds = [...new Set([...Object.keys(installed), ...Object.keys(enabledMap)])].sort();
  const plugins = await Promise.all(pluginIds.map(async (id) => {
    const at = id.lastIndexOf('@');
    const install = installed[id]?.find((i) => i.scope === 'user') || installed[id]?.[0];
    const base = {
      id,
      name: at > 0 ? id.slice(0, at) : id,
      marketplace: at > 0 ? id.slice(at + 1) : null,
      enabled: enabledMap[id] === true,
      installed: Boolean(install && (await exists(install.installPath))),
      version: install?.version || null,
      installPath: install?.installPath || null,
    };
    return base.installed ? { ...base, ...(await scanPlugin(id, install.installPath)) } : base;
  }));
  // Installed through the Claude desktop app: always active, managed by the app.
  for (const ap of await listAppPlugins()) {
    plugins.push({
      id: ap.id,
      name: ap.name,
      marketplace: ap.marketplace,
      enabled: true,
      installed: true,
      readOnly: true,
      source: 'claude-app',
      version: ap.version,
      installPath: ap.root,
      ...(await scanPlugin(ap.id, ap.root)),
    });
  }

  const activePlugins = plugins.filter((p) => p.enabled && p.installed);
  const hooks = [
    ...flattenHooks(settings.hooks, 'settings'),
    ...activePlugins.flatMap((p) => p.hooks),
  ];
  const mcpServers = [
    ...mcpEntries(claudeJson.mcpServers, 'user'),
    ...activePlugins.flatMap((p) => p.mcpServers),
  ];
  const agents = [
    ...(await markdownItems(path.join(CLAUDE_DIR, 'agents'), 'user')),
    ...activePlugins.flatMap((p) => p.agents),
  ];
  const commands = [
    ...(await markdownItems(path.join(CLAUDE_DIR, 'commands'), 'user')),
    ...activePlugins.flatMap((p) => p.commands),
  ];

  const claudeMdPath = path.join(CLAUDE_DIR, 'CLAUDE.md');
  const claudeMdStat = await fs.stat(claudeMdPath).catch(() => null);

  return {
    settings: {
      model: settings.model ?? null,
      theme: settings.theme ?? null,
      outputStyle: settings.outputStyle ?? null,
      statusLine: settings.statusLine?.command ?? null,
      envKeys: Object.keys(settings.env || {}),
      permissions: {
        defaultMode: settings.permissions?.defaultMode ?? null,
        allow: settings.permissions?.allow || [],
        ask: settings.permissions?.ask || [],
        deny: settings.permissions?.deny || [],
      },
    },
    claudeMd: claudeMdStat ? { path: claudeMdPath, bytes: claudeMdStat.size } : null,
    skills: (await listSkills()).filter((s) => s.source === 'personal' || s.source === 'claude.ai'),
    plugins: plugins.map(({ hooks: _h, mcpServers: _m, agents: _a, commands: _c, ...p }) => p),
    marketplaces: Object.entries(known).map(([name, m]) => ({
      name,
      source: m.source?.repo || m.source?.url || m.source?.path || null,
      lastUpdated: m.lastUpdated || null,
    })),
    hooks,
    mcpServers,
    agents,
    commands,
    stages: STAGES,
    instructions: await readInstructions(),
  };
}
