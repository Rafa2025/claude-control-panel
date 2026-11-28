import { runClaude, extractJsonObject } from './claude.js';
import { getPipelineEvidence } from './transcripts.js';
import { runChecks } from './checks.js';
import { getContextCost } from './cost.js';
import { advisorContext, ACTION_GUIDE, candidateBlocks, currentSetup, validateAdvisorActions } from './recommend.js';

// The pipeline analyst: unlike the chat advisor, it starts from evidence — how the
// pipeline behaved in recent sessions, health findings and always-on context cost —
// and returns a scored report. Its proposed fixes pass the advisor's validation,
// and the client applies them through the same diff-confirmed editors.

const SEVERITIES = ['high', 'medium', 'low'];
const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

export function normalizeReport(parsed, ctx, stageIds) {
  const findings = (Array.isArray(parsed?.findings) ? parsed.findings : [])
    .filter((f) => f && typeof f === 'object' && clip(f.title, 160))
    .slice(0, 10)
    .map((f) => ({
      severity: SEVERITIES.includes(f.severity) ? f.severity : 'low',
      stage: stageIds.has(f.stage) ? f.stage : null,
      title: clip(f.title, 160),
      evidence: clip(f.evidence, 500),
      recommendation: clip(f.recommendation, 500),
      actions: validateAdvisorActions(f.actions, ctx),
    }))
    .sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity));
  const score = Number.isFinite(parsed?.score) ? Math.max(0, Math.min(100, Math.round(parsed.score))) : null;
  return {
    score,
    summary: clip(parsed?.summary, 800),
    strengths: (Array.isArray(parsed?.strengths) ? parsed.strengths : []).map((x) => clip(x, 200)).filter(Boolean).slice(0, 5),
    findings,
  };
}

// Hook outcome keys end with the command's first 90 chars; a key whose command no
// current hook starts with came from a hook that has since been removed or replaced.
export function isRetired(key, inv) {
  const cmd = key.split(' · ').slice(2).join(' · ');
  return Boolean(cmd) && !inv.hooks.some((h) => (h.command || '').startsWith(cmd));
}

export async function analyzePipeline(inv, skillsCatalog, model = 'sonnet') {
  if (!['haiku', 'sonnet', 'opus'].includes(model)) throw Object.assign(new Error('Invalid model'), { status: 400 });
  const [evidence, checks, cost] = await Promise.all([getPipelineEvidence(), runChecks(inv), getContextCost(inv)]);
  const ctx = await advisorContext(inv, skillsCatalog, evidence.corrections.join(' '));
  const stageIds = new Set((inv.stages || []).map((st) => st.id));

  const prompt = [
    'You are a pipeline analyst for one developer\'s Claude Code setup. Audit how their session pipeline actually performs and say concretely how to make it better.',
    `Stages, in order: ${(inv.stages || []).map((st) => `${st.id} (${st.title}${st.events.length ? `: events ${st.events.join(', ')}` : ': rules only'})`).join('; ')}.`,
    'Hooks run on events (a Stop hook printing {"decision":"block"} makes Claude continue; guard Stop hooks with stop_hook_active). Rules are lines in ~/.claude/CLAUDE.md loaded into every session. Plugins, skills and MCP servers supply capabilities and cost always-on context.',
    'Judge from the evidence, and cite it (numbers, hook names, quoted corrections) in each finding. Look for: hooks that fire far more than they help or that error; rules that the corrections show are not followed or are missing; stages with nothing in them that the work clearly needs; expensive always-on items that the usage shows are never used; duplicates and conflicts; health errors.',
    'Give at most 8 findings, most important first; only real problems, no filler. Each may carry fix actions (or none if the fix is manual). Prefer few, high-value changes; never re-propose something already present. Never disable the plugin providing the active theme.',
    ACTION_GUIDE,
    currentSetup(ctx),
    candidateBlocks(ctx),
    `<usage_last_${evidence.windowDays}_days>\n${[
      `${evidence.sessions} sessions, ${evidence.prompts} user prompts`,
      `projects: ${evidence.projects.map(([k, n]) => `${k} ×${n}`).join(', ') || 'none'}`,
      `tool calls: ${evidence.tools.map(([k, n]) => `${k} ×${n}`).join(', ') || 'none'}`,
      `skill calls: ${evidence.skills.map(([k, n]) => `${k} ×${n}`).join(', ') || 'none'}`,
      'hook outcomes (type · event · command):',
      ...evidence.hooks.map(([k, n]) => `  ${k} ×${n}${isRetired(k, inv) ? ' (this command is no longer configured — history, not a live problem)' : ''}`),
    ].join('\n')}\n</usage_last_${evidence.windowDays}_days>`,
    `<prompts_that_look_like_corrections>\n${evidence.corrections.map((c) => `- ${c}`).join('\n') || '(none)'}\n</prompts_that_look_like_corrections>`,
    `<health_checks>\n${checks.map((c) => `${c.level}: ${c.message}`).join('\n') || '(all clear)'}\n</health_checks>`,
    `<always_on_context_tokens total="${cost.total}">\n${cost.items.slice(0, 25).map((it) => `${it.kind} ${it.name}: ${it.tokens ?? 'unmeasured'}`).join('\n')}\n</always_on_context_tokens>`,
    'Reply with ONLY JSON:',
    '{"score": <0-100 overall pipeline quality>, "summary": "<2-3 sentences>", "strengths": ["<short>"], "findings": [{"severity": "high|medium|low", "stage": "<stage id or null>", "title": "<short>", "evidence": "<what in the data shows it>", "recommendation": "<what to do>", "actions": [<action objects as above, each with a short "why">]}]}',
  ].join('\n');

  const parsed = extractJsonObject(await runClaude(prompt, model));
  if (!parsed) throw Object.assign(new Error('The analyst did not return a report — try again'), { status: 502 });
  return {
    ...normalizeReport(parsed, ctx, stageIds),
    evidence: { windowDays: evidence.windowDays, sessions: evidence.sessions, prompts: evidence.prompts, checks: checks.length, contextTokens: cost.total },
    model,
    at: new Date().toISOString(),
  };
}
