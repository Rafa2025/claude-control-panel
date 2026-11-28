// Writes carry this server run's token (see the guard in server/index.js).
let token = null;
async function request(url, options = {}) {
  const method = (options.method || 'GET').toUpperCase();
  if (method !== 'GET') {
    token ||= (await (await fetch('/api/session')).json()).token;
    options = { ...options, headers: { ...options.headers, 'x-ccp-token': token } };
  }
  const res = await fetch(url, options);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `${res.status} ${res.statusText}`);
  return body;
}

export const api = {
  listSkills: () => request('/api/skills'),
  setSkillState: (id, enabled) =>
    request(`/api/skills/${encodeURIComponent(id)}/state`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ enabled }),
    }),
  readSkill: (id) => request(`/api/skills/${encodeURIComponent(id)}/content`),
  writeSkill: (id, content) =>
    request(`/api/skills/${encodeURIComponent(id)}/content`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content }),
    }),
  marketplace: () => request('/api/marketplace'),
  installSkill: (id) =>
    request(`/api/marketplace/${encodeURIComponent(id)}/install`, { method: 'POST' }),
  suggestions: () => request('/api/suggestions'),
  dismissSuggestion: (url) =>
    request('/api/suggestions/dismiss', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url }),
    }),
  startScan: (topic, model) =>
    request('/api/suggestions/scan', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ topic, model }),
    }),
  inventory: () => request('/api/inventory'),
  setPluginEnabled: (id, enabled) =>
    request(`/api/plugins/${encodeURIComponent(id)}/state`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ enabled }),
    }),
  itemFiles: (kind, id) =>
    request(`/api/files?kind=${encodeURIComponent(kind)}&id=${encodeURIComponent(id)}`),
  itemFile: (kind, id, path) =>
    request(`/api/files/content?kind=${encodeURIComponent(kind)}&id=${encodeURIComponent(id)}&path=${encodeURIComponent(path)}`),
  checks: () => request('/api/checks'),
  contextCost: () => request('/api/cost'),
  hookTemplates: () => request('/api/hook-templates'),
  availablePlugins: (q) => request(`/api/plugins/available?q=${encodeURIComponent(q || '')}`),
  assistPipeline: (messages, model) =>
    request('/api/pipeline/assist', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ messages, model }),
    }),
  pluginDetail: (id) => request(`/api/plugins/detail?id=${encodeURIComponent(id)}`),
  skillDoc: (id) => request(`/api/marketplace/${encodeURIComponent(id)}/doc`),
  aiPickPlugins: (model) =>
    request('/api/plugins/ai-pick', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model }),
    }),
  installPlugin: (id) => request(`/api/plugins/${encodeURIComponent(id)}/install`, { method: 'POST' }),
  previewHook: (op) =>
    request('/api/hooks/preview', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ op }),
    }),
  previewInstruction: (op) =>
    request('/api/instructions/preview', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ op }),
    }),
  applyInstruction: (op, before) =>
    request('/api/instructions/apply', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ op, before }),
    }),
  applyHook: (op, before) =>
    request('/api/hooks/apply', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ op, before }),
    }),
  skillUsage: () => request('/api/skills/usage'),
  generateSkill: (description, model) =>
    request('/api/skills/generate', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ description, model }),
    }),
  createSkill: (id, content) =>
    request('/api/skills/create', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id, content }),
    }),
  deleteSkill: (id) =>
    request(`/api/skills/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  skillConflicts: () => request('/api/skills/conflicts'),
  installUpdate: (id) =>
    request(`/api/marketplace/${encodeURIComponent(id)}/install`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ update: true }),
    }),
  usage: () => request('/api/usage'),
  hookSample: (event) => request(`/api/hooks/sample?event=${encodeURIComponent(event)}`),
  testHook: (body) =>
    request('/api/hooks/test', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  analyzePipeline: (model) =>
    request('/api/pipeline/analyze', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model }),
    }),
  backups: () => request('/api/backups'),
  previewRestore: (name) =>
    request('/api/backups/preview', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name }),
    }),
  restoreBackup: (name, before) =>
    request('/api/backups/restore', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name, before }),
    }),
};
