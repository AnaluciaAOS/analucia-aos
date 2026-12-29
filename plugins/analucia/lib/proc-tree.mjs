// ORD-0081 part 4 (OBS-304): run a command with a time limit and, when the limit cuts it, end the WHOLE process tree (on Windows
// `taskkill /T /F` of the pid, elsewhere the process group), not only the shell. `spawnSync`'s own `timeout` kills the shell only
// and leaves its children alive. The call stays synchronous: a small runner (`proc-tree-runner.mjs`) owns the child and the timer.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const RUNNER = fileURLToPath(new URL('./proc-tree-runner.mjs', import.meta.url));

// Same shape as spawnSync's result for what the callers read: { status, stdout, stderr, error? } (error.code 'ETIMEDOUT' when cut).
export function runCutting(cmd, args, { cwd, env, timeout = 60000, maxBuffer = 16 * 1024 * 1024 } = {}) {
  const r = spawnSync(process.execPath, [RUNNER, JSON.stringify({ cmd, args, cwd, timeout, maxBuffer })], {
    encoding: 'utf8', env: env ?? process.env, maxBuffer: maxBuffer + 1024 * 1024, timeout: timeout + 15000, windowsHide: true,
  });
  let o = null;
  try { o = JSON.parse(r.stdout); } catch { /* the runner itself was cut or failed */ }
  if (!o) return { status: null, stdout: '', stderr: r.stderr ?? '', error: Object.assign(new Error('the runner did not answer'), { code: 'ETIMEDOUT' }) };
  return { status: o.status, stdout: o.stdout, stderr: o.stderr, ...(o.timedOut ? { error: Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' }) } : {}) };
}
