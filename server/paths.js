import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

export const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Runtime state. In the container this is a volume (DATA_DIR=/data).
export const DATA_DIR = process.env.DATA_DIR || path.join(PROJECT_ROOT, 'data');
export const CLAUDE_DIR = path.join(os.homedir(), '.claude');
export const CLAUDE_JSON = path.join(os.homedir(), '.claude.json');

// The Claude desktop app's data folder. Plugins installed through the app (from
// claude.ai) live under it, not under ~/.claude/plugins.
function defaultAppDir() {
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support', 'Claude');
  if (process.platform === 'win32') return path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'Claude');
  return path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'Claude');
}
export const CLAUDE_APP_DIR = process.env.CLAUDE_APP_DIR || defaultAppDir();
