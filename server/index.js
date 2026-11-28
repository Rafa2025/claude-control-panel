import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import {
  listSkills,
  setSkillState,
  readSkillContent,
  writeSkillContent,
  findConflicts,
  createSkill,
  deleteSkill,
} from './skills.js';
import { generateSkill } from './skillgen.js';
import { recentProjects, getSkillUsage } from './transcripts.js';
import { getInventory } from './inventory.js';
import {
  setPluginEnabled, previewHookChange, applyHookChange, previewInstructionChange, applyInstructionChange,
  listBackups, previewRestore, applyRestore,
} from './config.js';
import { testHook, sampleEvent } from './hooktest.js';
import { analyzePipeline } from './analyst.js';
import { PROJECT_ROOT } from './paths.js';
import { runChecks } from './checks.js';
import { listItemFiles, readItemFile } from './files.js';
import { getContextCost } from './cost.js';
import { templatesFor, INSTRUCTION_TEMPLATES, searchPlugins, aiPick, installPlugin, pluginDetail, assistPipeline } from './recommend.js';
import { getMarketplace, installSkill, getSkillDoc } from './marketplace.js';
import { startScan, getSuggestions, dismissSuggestion } from './suggester.js';
import { getUsage } from './usage.js';

const app = express();
const PORT = Number(process.env.PORT) || 4310;
// The container sets HOST=0.0.0.0 and publishes the port on 127.0.0.1 only.
const HOST = process.env.HOST || '127.0.0.1';

app.use(express.json({ limit: '2mb' }));

// This API can write hooks (commands Claude Code runs automatically), so only
// accept requests addressed to localhost (blocks DNS rebinding), and writes only
// from a localhost page carrying this run's token. The token comes from GET
// /api/session, which another site can't read (no CORS), and the custom header
// forces a CORS preflight this server never approves — so cross-site form posts
// and fetches can't write.
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;
const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;
const TOKEN = crypto.randomBytes(24).toString('hex');
const tokenOk = (t) => typeof t === 'string' && t.length === TOKEN.length && crypto.timingSafeEqual(Buffer.from(t), Buffer.from(TOKEN));
app.use((req, res, next) => {
  if (!LOCAL_HOST.test(req.headers.host || '')) return res.status(403).json({ error: 'Host not allowed' });
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    const origin = req.headers.origin;
    if (origin && !LOCAL_ORIGIN.test(origin)) return res.status(403).json({ error: 'Origin not allowed' });
    if (!tokenOk(req.headers['x-ccp-token'])) return res.status(403).json({ error: 'Missing or invalid session token — reload the page' });
  }
  next();
});

app.get('/api/session', (_req, res) => {
  res.set('cache-control', 'no-store').json({ token: TOKEN });
});

const wrap = (fn) => (req, res) =>
  fn(req, res).catch((err) => {
    res.status(err.status || 500).json({ error: err.message });
  });

app.get('/api/skills', wrap(async (_req, res) => {
  res.json({ skills: await listSkills() });
}));

app.get('/api/skills/usage', wrap(async (_req, res) => {
  res.json({ usage: await getSkillUsage() });
}));

app.get('/api/skills/conflicts', wrap(async (_req, res) => {
  res.json({ conflicts: await findConflicts() });
}));

app.post('/api/skills/generate', wrap(async (req, res) => {
  res.json(await generateSkill(req.body?.description, req.body?.model));
}));

app.post('/api/skills/create', wrap(async (req, res) => {
  res.json(await createSkill(req.body?.id, req.body?.content));
}));

app.put('/api/skills/:id/state', wrap(async (req, res) => {
  res.json(await setSkillState(req.params.id, req.body?.enabled));
}));

app.delete('/api/skills/:id', wrap(async (req, res) => {
  res.json(await deleteSkill(req.params.id));
}));

app.get('/api/skills/:id/content', wrap(async (req, res) => {
  res.json(await readSkillContent(req.params.id));
}));

app.put('/api/skills/:id/content', wrap(async (req, res) => {
  res.json(await writeSkillContent(req.params.id, req.body?.content));
}));

app.get('/api/marketplace', wrap(async (_req, res) => {
  res.json(await getMarketplace());
}));

app.get('/api/marketplace/:id/doc', wrap(async (req, res) => {
  res.json(await getSkillDoc(req.params.id));
}));

app.post('/api/marketplace/:id/install', wrap(async (req, res) => {
  res.json(await installSkill(req.params.id, { update: Boolean(req.body?.update) }));
}));

// --- session meta ---
app.get('/api/usage', wrap(async (_req, res) => {
  res.json(getUsage());
}));

app.get('/api/suggestions', wrap(async (_req, res) => {
  res.json(await getSuggestions());
}));

app.post('/api/suggestions/scan', wrap(async (req, res) => {
  res.json(await startScan(req.body?.topic, req.body?.model));
}));

app.post('/api/suggestions/dismiss', wrap(async (req, res) => {
  res.json(await dismissSuggestion(req.body?.url));
}));

app.get('/api/inventory', wrap(async (_req, res) => {
  res.json(await getInventory());
}));

app.get('/api/files', wrap(async (req, res) => {
  res.json(await listItemFiles(req.query.kind, req.query.id));
}));

app.get('/api/files/content', wrap(async (req, res) => {
  res.json(await readItemFile(req.query.kind, req.query.id, req.query.path));
}));

app.get('/api/checks', wrap(async (_req, res) => {
  res.json({ checks: await runChecks(await getInventory()) });
}));

app.get('/api/cost', wrap(async (_req, res) => {
  res.json(await getContextCost(await getInventory()));
}));

app.get('/api/hook-templates', wrap(async (_req, res) => {
  const inv = await getInventory();
  res.json({ templates: templatesFor(inv.hooks), instructionTemplates: INSTRUCTION_TEMPLATES });
}));

app.post('/api/instructions/preview', wrap(async (req, res) => {
  res.json(await previewInstructionChange(req.body?.op));
}));

app.post('/api/instructions/apply', wrap(async (req, res) => {
  res.json(await applyInstructionChange(req.body?.op, req.body?.before));
}));

app.get('/api/plugins/available', wrap(async (req, res) => {
  const inv = await getInventory();
  res.json(await searchPlugins(req.query.q, inv.plugins.flatMap((p) => [p.id, p.name])));
}));

app.post('/api/pipeline/assist', wrap(async (req, res) => {
  const [inv, market] = await Promise.all([getInventory(), getMarketplace()]);
  res.json(await assistPipeline(inv, market.skills || [], req.body?.messages, req.body?.model));
}));

app.post('/api/pipeline/analyze', wrap(async (req, res) => {
  const [inv, market] = await Promise.all([getInventory(), getMarketplace()]);
  res.json(await analyzePipeline(inv, market.skills || [], req.body?.model));
}));

app.get('/api/plugins/detail', wrap(async (req, res) => {
  res.json(await pluginDetail(req.query.id));
}));

app.post('/api/plugins/ai-pick', wrap(async (req, res) => {
  const inv = await getInventory();
  res.json({ picks: await aiPick(inv, await recentProjects(), req.body?.model) });
}));

app.post('/api/plugins/:id/install', wrap(async (req, res) => {
  res.json(await installPlugin(req.params.id));
}));

app.put('/api/plugins/:id/state', wrap(async (req, res) => {
  res.json(await setPluginEnabled(req.params.id, req.body?.enabled === true));
}));

app.post('/api/hooks/preview', wrap(async (req, res) => {
  res.json(await previewHookChange(req.body?.op));
}));

app.post('/api/hooks/apply', wrap(async (req, res) => {
  res.json(await applyHookChange(req.body?.op, req.body?.before));
}));

app.get('/api/hooks/sample', wrap(async (req, res) => {
  res.json({ input: JSON.stringify(sampleEvent(req.query.event), null, 2) });
}));

app.post('/api/hooks/test', wrap(async (req, res) => {
  res.json(await testHook(req.body || {}));
}));

app.get('/api/backups', wrap(async (_req, res) => {
  res.json({ backups: await listBackups() });
}));

app.post('/api/backups/preview', wrap(async (req, res) => {
  res.json(await previewRestore(req.body?.name));
}));

app.post('/api/backups/restore', wrap(async (req, res) => {
  res.json(await applyRestore(req.body?.name, req.body?.before));
}));

// Body-parser errors (malformed JSON) would otherwise get Express's HTML stack-trace page.
app.use('/api', (err, _req, res, _next) => {
  res.status(err.status || 500).json({ error: err.message });
});

// Serve the built client when present (container / `npm start`); in dev, Vite serves it.
const DIST = path.join(PROJECT_ROOT, 'client', 'dist');
if (fs.existsSync(DIST)) {
  app.use(express.static(DIST));
  app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(path.join(DIST, 'index.html')));
}

app.listen(PORT, HOST, () => {
  console.log(`[server] Claude Control Panel on http://${HOST}:${PORT}`);
});
