import { spawn } from 'node:child_process';
import os from 'node:os';

// Dry-run a hook command the way Claude Code would: sample event JSON on stdin,
// then read stdout / exit code into what Claude Code would do with them.
// It runs where this server runs (the container, under Docker), not necessarily the host.

const bad = (msg) => Object.assign(new Error(msg), { status: 400 });
const MAX_OUT = 64 * 1024;

const base = () => ({
  session_id: 'test-session',
  transcript_path: `${os.homedir()}/.claude/projects/test/transcript.jsonl`,
  cwd: process.cwd(),
  permission_mode: 'default',
});

export function sampleEvent(event) {
  const tool = { tool_name: 'Bash', tool_input: { command: 'ls -la', description: 'List files' } };
  const samples = {
    SessionStart: { source: 'startup' },
    UserPromptSubmit: { prompt: 'Add a dark mode toggle to the settings page' },
    PreToolUse: tool,
    PermissionRequest: tool,
    PostToolUse: { ...tool, tool_response: { stdout: 'total 0', stderr: '', interrupted: false } },
    Notification: { message: 'Claude needs your permission to use Bash' },
    Stop: { stop_hook_active: false },
    SubagentStop: { stop_hook_active: false },
    PreCompact: { trigger: 'manual', custom_instructions: '' },
    SessionEnd: { reason: 'exit' },
  };
  if (!(event in samples)) throw bad('Unknown hook event');
  return { ...base(), hook_event_name: event, ...samples[event] };
}

function interpret(event, { code, stdout, timedOut }) {
  if (timedOut) return 'Timed out — Claude Code would cancel the hook and carry on.';
  if (code === 2) {
    return {
      PreToolUse: 'Blocks the tool call; stderr is shown to Claude.',
      PermissionRequest: 'Denies the permission; stderr is shown to Claude.',
      UserPromptSubmit: 'Blocks the prompt and erases it; stderr is shown to the user.',
      Stop: 'Prevents stopping; stderr is shown to Claude, which keeps going.',
      SubagentStop: 'Prevents the subagent stopping; stderr is shown to it.',
      PostToolUse: 'stderr is shown to Claude (the tool already ran).',
    }[event] || 'Exit 2 — stderr is shown to the user; nothing is blocked.';
  }
  if (code !== 0) return `Exit ${code} — non-blocking error; stderr is shown to the user and Claude Code carries on.`;
  const out = stdout.trim();
  let json = null;
  try { json = out.startsWith('{') ? JSON.parse(out) : null; } catch { /* plain text */ }
  if (json) {
    const parts = [];
    if (json.continue === false) parts.push(`Stops Claude entirely${json.stopReason ? ` (“${json.stopReason}”)` : ''}.`);
    if (json.decision === 'block') {
      parts.push(['Stop', 'SubagentStop'].includes(event)
        ? `Blocks stopping — Claude continues with: “${json.reason || ''}”`
        : `Blocks — reason given to Claude: “${json.reason || ''}”`);
    }
    const pd = json.hookSpecificOutput?.permissionDecision;
    if (pd) parts.push(`Permission decision: ${pd}${json.hookSpecificOutput.permissionDecisionReason ? ` (“${json.hookSpecificOutput.permissionDecisionReason}”)` : ''}.`);
    if (json.hookSpecificOutput?.additionalContext) parts.push('Adds context for Claude.');
    return parts.join(' ') || 'Valid JSON output with no decision — no effect.';
  }
  if (out && ['UserPromptSubmit', 'SessionStart'].includes(event)) return 'stdout is added to Claude’s context.';
  return 'Allowed — no effect on Claude (stdout only appears in transcript mode).';
}

export async function testHook({ event, command, timeout, input } = {}) {
  if (typeof command !== 'string' || !command.trim()) throw bad('command is required');
  let stdin;
  if (input == null || input === '') stdin = JSON.stringify(sampleEvent(event));
  else if (typeof input === 'string') {
    try { stdin = JSON.stringify(JSON.parse(input)); } catch { throw bad('Event JSON is not valid JSON'); }
    sampleEvent(event); // validates the event name
  } else throw bad('input must be a JSON string');
  const seconds = Number.isInteger(timeout) && timeout > 0 ? Math.min(timeout, 60) : 10;

  return new Promise((resolve) => {
    const child = spawn('sh', ['-c', command], { cwd: os.homedir(), env: process.env });
    let stdout = '', stderr = '', timedOut = false;
    const cap = (s, d) => (s.length < MAX_OUT ? s + d : s);
    child.stdout.on('data', (d) => { stdout = cap(stdout, d); });
    child.stderr.on('data', (d) => { stderr = cap(stderr, d); });
    child.stdin.on('error', () => {}); // command may exit without reading stdin
    child.stdin.end(stdin);
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, seconds * 1000);
    child.on('error', (err) => { stderr += err.message; });
    child.on('close', (code) => {
      clearTimeout(timer);
      const result = { code: timedOut ? null : code, stdout: stdout.slice(0, MAX_OUT), stderr: stderr.slice(0, MAX_OUT), timedOut };
      resolve({ ...result, input: stdin, effect: interpret(event, result) });
    });
  });
}
