import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

export const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Runtime state. In the container this is a volume (DATA_DIR=/data).
export const DATA_DIR = process.env.DATA_DIR || path.join(PROJECT_ROOT, 'data');
export const CLAUDE_DIR = path.join(os.homedir(), '.claude');
export const CLAUDE_JSON = path.join(os.homedir(), '.claude.json');
