// ORD-0047 part 3 (OBS-205): "not worse than before". An order closed with a test in red that it had not touched and the
// next order inherited it. `aos tests baseline <ID>` runs the tests of the project (project.json `tests`) on the untouched
// tree and records every test and whether it passed; `aos tests compare <ID>` runs them again and fails on any test that
// passed in the baseline and fails now, wherever it is. A test that already failed is listed apart and does not fail it.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readProject } from './cost.mjs';
import { slowestTests } from './check-limit.mjs';
import { codeIdentity } from './suite-identity.mjs';

const evidenceDir = (root, id) => join(root, '.analucia', 'evidence', id);
export const baselineRel = (id) => `.analucia/evidence/${id}/tests-baseline.json`;

// ORD-0068 part 4 (OBS-269): the `tests` key a project without one is offered at setup, from the runner it shows: a
// `test` script of package.json, or files that use `node --test`. Null when none is recognised. It writes nothing.
export function proposeTests(root) {
  const NODE = 'node --test --test-reporter=tap';
  try {
    const script = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).scripts?.test;
    if (script && !/no test specified/i.test(script)) {
      if (!/^\s*node\s+--test(?=\s|$)/.test(script)) return { command: 'npm test', report: 'tap' };
      return { command: /--test-reporter/.test(script) ? script.trim() : script.trim().replace(/^node\s+--test/, NODE), report: 'tap' };
    }
  } catch { /* no package.json */ }
  const r = spawnSync('git', ['-C', root, 'ls-files', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  let files = r.status === 0 ? r.stdout.split('\n') : [];
  if (r.status !== 0) {
    try { files = readdirSync(root, { recursive: true }).map((f) => String(f).replace(/\\/g, '/')); } catch { files = []; }
  }
  const usesNode = files.filter((f) => !/(^|\/)(node_modules|\.analucia)\//.test(f) && /(\.(test|spec)\.[cm]?js|(^|\/)tests?\/[^/]+\.[cm]?js)$/.test(f))
    .some((f) => { try { return /['"]node:test['"]/.test(readFileSync(join(root, f), 'utf8')); } catch { return false; } });
  return usesNode ? { command: NODE, report: 'tap' } : null;
}

// The tests of a TAP stream: { name: 'pass' | 'fail' | 'skip' }. Subtests are named by their path ("a > b").
export function parseTap(text) {
  const out = {};
  const stack = []; // [{ indent, name }]
  for (const raw of String(text).replace(/\r\n/g, '\n').split('\n')) {
    const sub = /^(\s*)# Subtest: (.*)$/.exec(raw);
    if (sub) {
      while (stack.length && stack.at(-1).indent >= sub[1].length) stack.pop();
      stack.push({ indent: sub[1].length, name: sub[2].trim() });
      continue;
    }
    const ok = /^(\s*)(not ok|ok) \d+ - (.*?)(?:\s+#\s*(SKIP|TODO)\b.*)?$/.exec(raw);
    if (!ok) continue;
    const indent = ok[1].length;
    while (stack.length && stack.at(-1).indent > indent) stack.pop();
    const parents = stack.filter((s) => s.indent < indent).map((s) => s.name);
    let name = [...parents, ok[3].trim()].join(' > ');
    for (let n = 2; name in out; n++) name = `${[...parents, ok[3].trim()].join(' > ')} #${n}`;
    out[name] = ok[4] ? 'skip' : ok[2] === 'ok' ? 'pass' : 'fail';
  }
  return out;
}

// ORD-0084: the closing summary of a TAP run ("# tests N", "# pass N", …). Null when the runner never printed it (the run was cut).
// ORD-0088: a command may hold several TAP runs. A summary is a block: the consecutive "# <key> N" lines from "# tests N", with at
// least tests, pass and fail. The figures of every block are added; an isolated line that looks like one is not a block.
export function parseTapSummary(text) {
  const lines = String(text).replace(/\r\n/g, '\n').split('\n');
  const total = {};
  let blocks = 0;
  for (let i = 0; i < lines.length; i++) {
    if (!/^# tests \d+\s*$/.test(lines[i])) continue;
    const block = {};
    let j = i;
    for (; j < lines.length; j++) {
      const m = /^# (\w+) (\d+(?:\.\d+)?)\s*$/.exec(lines[j]);
      if (!m) break;
      if (!(m[1] in block)) block[m[1]] = Number(m[2]);
    }
    if ('tests' in block && 'pass' in block && 'fail' in block) {
      blocks++;
      for (const k of ['tests', 'pass', 'fail', 'cancelled', 'skipped', 'todo']) if (k in block) total[k] = (total[k] ?? 0) + block[k];
      i = j - 1;
    }
  }
  return blocks ? total : null;
}
// ORD-0084: a run is complete only when its closing summary was printed and the count in it equals the tests recorded.
// Returns null when complete, else the sentence that says why not.
export function cutReason(summary, recorded) {
  if (!summary) return 'the runner printed no closing summary';
  if (summary.tests !== recorded) return `the closing summary says ${summary.tests} test(s), ${recorded} were recorded`;
  return null;
}

const unxml = (s) => s.replace(/&(amp|lt|gt|quot|apos);/g, (_, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[e]);
// The tests of a JUnit file: { "classname > name": 'pass' | 'fail' | 'skip' }.
export function parseJunit(xml) {
  const out = {};
  for (const m of String(xml).matchAll(/<testcase\b([^>]*?)(\/>|>([\s\S]*?)<\/testcase>)/g)) {
    const attr = (k) => unxml(new RegExp(`\\b${k}="([^"]*)"`).exec(m[1])?.[1] ?? '');
    const cls = attr('classname');
    let name = cls ? `${cls} > ${attr('name')}` : attr('name');
    for (let n = 2; name in out; n++) name = `${cls ? `${cls} > ` : ''}${attr('name')} #${n}`;
    const inner = m[3] ?? '';
    out[name] = /<(failure|error)\b/.test(inner) ? 'fail' : /<skipped\b/.test(inner) ? 'skip' : 'pass';
  }
  return out;
}

// Runs the tests of the project. { tests: { name: status }, exit, ran } or throws an Error with a sentence.
export function runProjectTests(root) {
  const cfg = readProject(root)?.tests;
  if (!cfg) throw Object.assign(new Error('project.json has no "tests" key: { "command": "…", "report": "tap" | "junit:<path>" }'), { code: 'E_FIELD_TYPE' });
  const t0 = Date.now();
  const r = spawnSync(cfg.command, { cwd: root, shell: true, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, timeout: 60 * 60000 }); // ORD-0053 part 2: the suite has 60 minutes, as its check
  const output = `${r.stdout ?? ''}${r.stderr ?? ''}`; // ORD-0067 part 2: the whole of what the run printed
  const failed = (message) => Object.assign(new Error(message), { output });
  let tests;
  if (cfg.report === 'tap') tests = parseTap(r.stdout ?? '');
  else {
    const file = join(root, cfg.report.slice('junit:'.length));
    if (!existsSync(file)) throw failed(`the command did not write ${cfg.report.slice('junit:'.length)}`);
    tests = parseJunit(readFileSync(file, 'utf8'));
  }
  if (!Object.keys(tests).length) throw failed(`the command wrote no test result in the ${cfg.report.split(':')[0]} format (exit ${r.status ?? 'none'}): ${`${r.stderr ?? ''}`.trim().split('\n').slice(-3).join(' ')}`);
  const ran = Object.keys(tests).length;
  // ORD-0084: junit is written whole by the runner, so only a run that ended (exit code) is complete; tap must close with its summary.
  const summary = cfg.report === 'tap' ? parseTapSummary(r.stdout ?? '') : null;
  const cut = cfg.report === 'tap' ? cutReason(summary, ran) : (r.status === null ? 'the runner did not end (no exit code)' : null);
  return { tests, exit: r.status, ran, ms: Date.now() - t0, slowest: cfg.report === 'tap' ? slowestTests(r.stdout ?? '') : [], output, complete: cut === null, cut, summary };
}

// ORD-0084: the five figures of a suite call: ran, passed, failed, skipped (with cancelled) and absent from the baseline.
export function suiteFigures(run, before) {
  const st = Object.values(run.tests);
  const absent = before ? compareTests(before, run.tests).missing : [];
  return {
    ran: run.ran,
    passed: st.filter((x) => x === 'pass').length,
    failed: st.filter((x) => x === 'fail').length,
    skipped: (run.skipped ?? st.filter((x) => x === 'skip').length) + (run.cancelled ?? 0),
    absent,
  };
}

// ORD-0060 part 1: the last whole-suite call of an order, written by `aos check suite`: { order, recorded, ran, passed,
// failed }. A report that states a suite total is compared with it (lib/report.mjs).
export const suiteCallRel = (id) => `.analucia/evidence/${id}/suite-last.json`;
// ORD-0067 part 2 (OBS-283): the whole output of the last `aos check suite` of an order, so that nobody needs it printed.
export const suiteLogRel = (id) => `.analucia/evidence/${id}/suite.log`;
export function writeSuiteLog(root, id, output) {
  mkdirSync(evidenceDir(root, id), { recursive: true });
  writeFileSync(join(root, suiteLogRel(id)), String(output ?? ''));
  return suiteLogRel(id);
}
export function recordSuiteCall(root, id, run, { now = new Date(), identity = null, code = null } = {}) {
  const statuses = Object.values(run.tests);
  // ORD-0077: the identity of the call and the status of each test, so that the same identity can reuse it.
  // ORD-0084: a call is reusable only when it is complete; a cut call keeps its figures and says so, with no identity and no tests.
  const complete = run.complete === true;
  const call = { order: id, recorded: now.toISOString(), ran: run.ran, passed: statuses.filter((s) => s === 'pass').length, failed: statuses.filter((s) => s === 'fail').length, complete, ...(run.summary ? { skipped: run.summary.skipped ?? 0, cancelled: run.summary.cancelled ?? 0 } : {}), ...(complete ? {} : { cut: run.cut ?? 'the run is not complete' }), ...(Number.isFinite(run.ms) ? { ms: run.ms } : {}), ...(identity && complete ? { identity, code, tests: run.tests } : {}) };
  mkdirSync(evidenceDir(root, id), { recursive: true });
  writeFileSync(join(root, suiteCallRel(id)), `${JSON.stringify(call, null, 2)}\n`);
  return call;
}

// ORD-0077: a record a later call may reuse: it carries its tests, ran something and nothing failed. A failing record is never reused.
// ORD-0084: and complete: a record that does not say so (older than this rule, or cut) is never reused.
const reusable = (r) => r && r.complete === true && r.tests && typeof r.tests === 'object' && Object.keys(r.tests).length > 0 && !Object.values(r.tests).includes('fail');
const asRun = (r) => ({ tests: r.tests, exit: 0, ran: Object.keys(r.tests).length, ms: r.ms, slowest: [], output: '', reused: r.recorded, complete: true, skipped: r.skipped, cancelled: r.cancelled });
// The last record of the order `id` when its identity is `identity` and it passed; null otherwise.
export function reusableSuiteCall(root, id, identity) {
  if (!identity) return null;
  const r = lastSuiteCall(root, id);
  return r && r.identity === identity && reusable(r) ? asRun(r) : null;
}
// The newest recorded call (suite call or baseline) of any order whose code identity is `code`, and that passed.
export function reusableForCode(root, code) {
  if (!code) return null;
  let dirs = [];
  try { dirs = readdirSync(join(root, '.analucia', 'evidence')); } catch { return null; }
  let best = null;
  for (const dir of dirs) {
    for (const rel of [suiteCallRel(dir), baselineRel(dir)]) {
      let r;
      try { r = JSON.parse(readFileSync(join(root, rel), 'utf8')); } catch { continue; }
      if (r?.code === code && reusable(r) && (!best || String(r.recorded) > String(best.recorded))) best = r;
    }
  }
  return best ? asRun(best) : null;
}
export function lastSuiteCall(root, id) {
  try { return JSON.parse(readFileSync(join(root, suiteCallRel(id)), 'utf8')); } catch { return null; }
}

// ORD-0081 part 6: what the suite did for a verification that began at `since` (ISO time): { reused: <run> } when the record of the
// order is older (the call reused it), { ranMin } when the call wrote it after `since`; null when the order has no record.
export function suiteOutcome(root, id, since) {
  const r = lastSuiteCall(root, id);
  if (!r?.recorded) return null;
  if (String(r.recorded) < String(since)) return { reused: r.recorded };
  return { ranMin: Number.isFinite(r.ms) ? Math.max(1, Math.round(r.ms / 60000)) : 1 };
}

// ORD-0067 part 1: how long the last recorded suite call of this project took, in milliseconds, over the suite calls and
// the baselines of every order; null when no record says it.
export function lastSuiteMs(root) {
  let dirs = [];
  try { dirs = readdirSync(join(root, '.analucia', 'evidence')); } catch { return null; }
  let last = null;
  for (const id of dirs) {
    for (const rel of [suiteCallRel(id), baselineRel(id)]) {
      let r;
      try { r = JSON.parse(readFileSync(join(root, rel), 'utf8')); } catch { continue; }
      if (Number.isFinite(r?.ms) && (!last || String(r.recorded) > String(last.recorded))) last = r;
    }
  }
  return last ? last.ms : null;
}

// ORD-0067 part 1: one suite call for everything that asks it: it runs the first time; the same result (or the same
// failure) is given back after.
export function oneSuite(root) {
  let held = null;
  return () => {
    if (!held) {
      try { held = { run: reusableForCode(root, codeIdentity(root)) ?? runProjectTests(root) }; } catch (error) { held = { error }; }
    }
    if (held.error) throw held.error;
    return held.run;
  };
}

// Records the baseline. Returns { path, ran, failing }. `run`: gives the suite result (default: the suite runs now).
export function testsBaseline(root, id, { now = new Date(), run: suite = () => runProjectTests(root) } = {}) {
  const code = codeIdentity(root);
  const run = suite();
  // ORD-0084: a cut run is never a baseline.
  if (run.complete === false) throw new Error(`the run was cut: ${run.cut ?? 'it is not complete'}; no baseline was recorded`);
  mkdirSync(evidenceDir(root, id), { recursive: true });
  writeFileSync(join(root, baselineRel(id)), `${JSON.stringify({ order: id, recorded: now.toISOString(), complete: run.complete === true, ...(code ? { code } : {}), ...(Number.isFinite(run.ms) ? { ms: run.ms } : {}), tests: run.tests }, null, 2)}\n`);
  return { path: baselineRel(id), ran: run.ran, failing: Object.entries(run.tests).filter(([, s]) => s === 'fail').map(([n]) => n) };
}

// Pure comparison: what passed before and fails now, what failed before, what is gone.
export function compareTests(before, now) {
  const worse = [];
  const alreadyFailing = [];
  const missing = [];
  for (const [name, status] of Object.entries(before)) {
    if (status === 'fail') alreadyFailing.push(name);
    else if (status === 'pass') {
      if (!(name in now)) missing.push(name);
      else if (now[name] === 'fail') worse.push(name);
    }
  }
  return { worse, alreadyFailing, missing };
}

export function testsCompare(root, id) {
  const file = join(root, baselineRel(id));
  if (!existsSync(file)) throw new Error(`there is no baseline: run "aos tests baseline ${id}" on the untouched tree first (${baselineRel(id)})`);
  const before = JSON.parse(readFileSync(file, 'utf8')).tests;
  const run = runProjectTests(root);
  if (run.complete === false) throw new Error(`the run was cut: ${run.cut}`);
  return { ...compareTests(before, run.tests), ran: run.ran, was: Object.keys(before).length };
}
