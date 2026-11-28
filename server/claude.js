import { execFile } from 'node:child_process';
import { recordUsage } from './usage.js';

const CALL_TIMEOUT = 3 * 60 * 1000;

// Headless `claude -p` calls (skill generation, plugin AI pick). Same env-scrub
// pattern as suggester.js: session-scoped Claude Code vars
// redirect child CLIs to a session proxy and cause 401s.
function cleanEnv() {
  return Object.fromEntries(
    Object.entries(process.env).filter(
      ([k]) => !/^(ANTHROPIC_|CLAUDE_CODE_|CLAUDECODE|CLAUDE_EFFORT|CLAUDE_AGENT_|CLAUDE_FLOW_)/.test(k)
    )
  );
}

// A spawn failure where the process never produced output — e.g. the claude
// binary is momentarily missing because Claude Code is auto-updating (its
// Bun executable throws "ENOENT: Bun could not find a file"). These are
// transient and safe to retry: no tokens were spent since nothing ran.
function isTransientSpawnError(msg) {
  return /ENOENT|could not find a file|spawn|not found/i.test(msg || '');
}

function claudeOnce(prompt, model) {
  return new Promise((resolve, reject) => {
    const child = execFile(
      'claude',
      // --safe-mode: the panel's own calls must not run the user's pipeline (hooks,
      // CLAUDE.md rules, plugins) — a Stop review hook would replace the JSON
      // result with its review message. Auth and built-in tools still work.
      ['-p', prompt, '--model', model, '--output-format', 'json', '--safe-mode'],
      { timeout: CALL_TIMEOUT, maxBuffer: 8 * 1024 * 1024, env: cleanEnv() },
      (err, stdout) => {
        if (err && !stdout) {
          const e = new Error(err.killed ? 'Claude call timed out' : err.message);
          e.transient = !err.killed && isTransientSpawnError(err.message);
          return reject(e);
        }
        try {
          const wrapper = JSON.parse(stdout);
          recordUsage(wrapper.usage);
          if (wrapper.is_error) {
            return reject(
              new Error(`Claude CLI: ${wrapper.result || 'unknown error'} — if this is an auth error, run \`claude login\` in a terminal.`)
            );
          }
          resolve(String(wrapper.result ?? ''));
        } catch {
          resolve(String(stdout));
        }
      }
    );
    // Close stdin so the CLI doesn't wait ~3s for piped input on every call.
    child.stdin?.end();
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Retry once on a transient spawn failure (e.g. binary mid-update). Turn a
// cryptic "ENOENT: Bun could not find a file" into an actionable message.
export async function runClaude(prompt, model) {
  try {
    return await claudeOnce(prompt, model);
  } catch (err) {
    if (!err.transient) throw err;
    await sleep(1500);
    try {
      return await claudeOnce(prompt, model);
    } catch (err2) {
      if (err2.transient) {
        throw new Error(
          'Claude CLI could not run — it may be mid-update or not on PATH. Wait a moment and try again.'
        );
      }
      throw err2;
    }
  }
}

export function extractJsonObject(text) {
  const start = text.indexOf('{');
  if (start === -1) return null;
  for (let end = text.length; end > start; end--) {
    try {
      const v = JSON.parse(text.slice(start, end));
      if (v && typeof v === 'object' && !Array.isArray(v)) return v;
    } catch { /* keep shrinking */ }
  }
  return null;
}
