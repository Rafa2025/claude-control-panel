import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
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
import { listSessions, getSessionActivity, getSkillUsage } from './sessions.js';
import { getInventory } from './inventory.js';
import { setPluginEnabled, previewHookChange, applyHookChange } from './config.js';
import { PROJECT_ROOT } from './paths.js';
import { runChecks } from './checks.js';
import { getContextCost } from './cost.js';
import { HOOK_TEMPLATES, searchPlugins, aiPick, installPlugin } from './recommend.js';
import { getMarketplace, installSkill } from './marketplace.js';
import { startScan, getSuggestions, dismissSuggestion } from './suggester.js';
import { analyze, finalize, exportPrompt } from './advisor.js';
import { appendEntry, listEntries, deleteEntry } from './history.js';
import { getUsage } from './usage.js';
import { getHealth } from './health.js';

const app = express();
const PORT = Number(process.env.PORT) || 4310;
// The container sets HOST=0.0.0.0 and publishes the port on 127.0.0.1 only.
const HOST = process.env.HOST || '127.0.0.1';

app.use(express.json({ limit: '2mb' }));

// This API can write hooks (commands Claude Code runs automatically), so only
// accept requests addressed to localhost, and writes only from a localhost page.
// Blocks DNS-rebinding and cross-site form posts.
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;
const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;
app.use((req, res, next) => {
  if (!LOCAL_HOST.test(req.headers.host || '')) return res.status(403).json({ error: 'Host not allowed' });
  const origin = req.headers.origin;
  if (req.method !== 'GET' && origin && !LOCAL_ORIGIN.test(origin)) {
    return res.status(403).json({ error: 'Origin not allowed' });
  }
  next();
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

app.post('/api/marketplace/:id/install', wrap(async (req, res) => {
  res.json(await installSkill(req.params.id, { update: Boolean(req.body?.update) }));
}));

// --- AI Advisor ---
app.post('/api/advisor/analyze', wrap(async (req, res) => {
  const result = await analyze(req.body?.request, req.body?.model);
  if (!result.needsClarification && result.draftPrompt) {
    result.historyEntry = await appendEntry({
      request: req.body.request,
      recommendedSkills: result.recommendedSkills,
      draftPrompt: result.draftPrompt,
    });
  }
  res.json(result);
}));

app.post('/api/advisor/finalize', wrap(async (req, res) => {
  const result = await finalize(req.body?.request, req.body?.answers, req.body?.model);
  if (result.draftPrompt) {
    result.historyEntry = await appendEntry({
      request: req.body.request,
      recommendedSkills: result.recommendedSkills,
      draftPrompt: result.draftPrompt,
    });
  }
  res.json(result);
}));

app.post('/api/advisor/export', wrap(async (req, res) => {
  res.json(await exportPrompt(req.body?.draftPrompt));
}));

app.get('/api/advisor/history', wrap(async (_req, res) => {
  res.json({ entries: await listEntries() });
}));

app.delete('/api/advisor/history/:id', wrap(async (req, res) => {
  res.json(await deleteEntry(req.params.id));
}));

// --- session meta ---
app.get('/api/usage', wrap(async (_req, res) => {
  res.json(getUsage());
}));

app.get('/api/health', wrap(async (_req, res) => {
  res.json(await getHealth());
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

app.get('/api/checks', wrap(async (_req, res) => {
  res.json({ checks: await runChecks(await getInventory()) });
}));

app.get('/api/cost', wrap(async (_req, res) => {
  res.json(await getContextCost(await getInventory()));
}));

app.get('/api/hook-templates', (_req, res) => {
  res.json({ templates: HOOK_TEMPLATES });
});

app.get('/api/plugins/available', wrap(async (req, res) => {
  const inv = await getInventory();
  res.json(await searchPlugins(req.query.q, inv.plugins.map((p) => p.id)));
}));

app.post('/api/plugins/ai-pick', wrap(async (req, res) => {
  const inv = await getInventory();
  const projects = [...new Set((await listSessions()).map((s) => s.project).filter(Boolean))];
  res.json({ picks: await aiPick(inv, projects, req.body?.model) });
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

app.get('/api/sessions', wrap(async (_req, res) => {
  res.json({ sessions: await listSessions() });
}));

app.get('/api/sessions/:id/activity', wrap(async (req, res) => {
  res.json(await getSessionActivity(req.params.id));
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
