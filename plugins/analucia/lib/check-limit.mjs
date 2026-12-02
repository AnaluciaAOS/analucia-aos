// ORD-0053 part 2 (AMD-0038): the time limit of one check of a verify file. A check whose command runs the whole suite
// (`aos check suite`, or the test command of the project) has 60 minutes; every other check has 15, as before.
import { spawnSync } from 'node:child_process';
import { readProject } from './cost.mjs';

export const SUITE_LIMIT_MS = 60 * 60000;
export const CHECK_LIMIT_MS = 15 * 60000;

// The one function that gives the limit, in milliseconds, of the check whose command is `run`.
export function checkLimitMs(root, run) {
  const cmd = String(run ?? '');
  if (/\bcheck\s+suite\b/.test(cmd)) return SUITE_LIMIT_MS;
  const tests = root ? readProject(root)?.tests?.command : null;
  if (tests && cmd.includes(tests)) return SUITE_LIMIT_MS;
  return CHECK_LIMIT_MS;
}

// The sentence of a check that ended because of its limit (it did not fail).
export const cutLine = (ms) => `did not end in ${Math.round(ms / 60000 * 100) / 100} minutes (cut by the limit; it did not fail). next (director): decide whether to raise the limit or to run the check by hand; it still counts as not passed`;

// Runs a check under its limit. `limitMs` may be injected (a test uses a small one). Returns the spawn result and `cut`.
export function runLimited(bash, root, run, { limitMs } = {}) {
  const ms = limitMs ?? checkLimitMs(root, run);
  const r = spawnSync(bash, ['-c', run], { cwd: root, encoding: 'utf8', timeout: ms, maxBuffer: 64 * 1024 * 1024 });
  const cut = r.error?.code === 'ETIMEDOUT';
  return { r, cut, ms };
}

// The output lines of a check: what it printed, and the line that says it was cut.
export const outputOf = ({ r, cut, ms }) => `${(r.stdout ?? '') + (r.stderr ?? '') + (cut ? `\n${cutLine(ms)}` : r.error ? `\n${r.error.message}` : '')}`.trimEnd();

// `aos check suite`: how long the suite took and its n slowest tests, from the `duration_ms` lines of a TAP stream.
export function slowestTests(tap, n = 5) {
  const out = [];
  const stack = [];
  for (const raw of String(tap).replace(/\r\n/g, '\n').split('\n')) {
    const sub = /^(\s*)# Subtest: (.*)$/.exec(raw);
    if (sub) { while (stack.length && stack.at(-1).indent >= sub[1].length) stack.pop(); stack.push({ indent: sub[1].length, name: sub[2].trim() }); continue; }
    const ok = /^(\s*)(?:not ok|ok) \d+ - (.*?)(?:\s+#\s*(?:SKIP|TODO)\b.*)?$/.exec(raw);
    if (ok) { out.push({ indent: ok[1].length, name: [...stack.filter((s) => s.indent < ok[1].length).map((s) => s.name), ok[2].trim()].join(' > '), ms: null }); continue; }
    const d = /^\s*duration_ms:\s*([\d.]+)/.exec(raw);
    if (d) { const last = [...out].reverse().find((t) => t.ms === null); if (last) last.ms = Number(d[1]); }
  }
  return out.filter((t) => t.ms !== null).sort((a, b) => b.ms - a.ms).slice(0, n).map((t) => ({ name: t.name, ms: t.ms }));
}

export const durationLines = (ms, slow) => [`suite: took ${(ms / 1000).toFixed(1)} s (${(ms / 60000).toFixed(1)} min)`, ...slow.map((t, i) => `  slowest ${i + 1}: ${(t.ms / 1000).toFixed(2)} s  ${t.name}`)];
