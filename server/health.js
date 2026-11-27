import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const pexecFile = promisify(execFile);

let cache = { at: 0, result: null };

// `claude auth status` reports login state as JSON on every platform, including
// macOS where credentials live in the Keychain rather than a file.
async function checkClaude() {
  try {
    const { stdout } = await pexecFile('claude', ['auth', 'status'], { timeout: 15000 });
    const status = JSON.parse(stdout);
    return { cli: 'ok', credentials: status.loggedIn ? 'ok' : 'expired' };
  } catch (err) {
    // ENOENT = binary missing; anything else means it ran but we couldn't read auth
    return err.code === 'ENOENT'
      ? { cli: 'error', credentials: 'unknown' }
      : { cli: 'ok', credentials: 'unknown' };
  }
}

export async function getHealth() {
  if (cache.result && Date.now() - cache.at < 25_000) return cache.result;
  const result = await checkClaude();
  cache = { at: Date.now(), result };
  return result;
}
