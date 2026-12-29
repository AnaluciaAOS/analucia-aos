// ORD-0051 part 1: the library of reusable checks, `aos check <name> …`. One place for the checks a verify file runs,
// each with its own tests and each saying, when it fails, who fixes it (executor, director or owner) in one line.
// Rule of the library (OBS-201): a check with nothing to check FAILS ("nothing to check"); it passes on an empty input
// only with `--empty-ok`, which the order must say and FIRMAR shows before the typed PLACE.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { watchSuite } from './background.mjs';
import { liveCheck } from './live-check.mjs';
import { runProjectTests, compareTests, baselineRel, recordSuiteCall, suiteFigures, writeSuiteLog, suiteLogRel, reusableSuiteCall } from './not-worse.mjs';
import { codeIdentity, suiteIdentity } from './suite-identity.mjs';
import { durationLines } from './check-limit.mjs';
import { smokeCheck } from './smoke-check.mjs';
import { textCheck } from './text-check.mjs';
import { compareFileHash } from './hash-check.mjs';
import { trailerCheck } from './guards.mjs';
import { pluginInstall } from './cli.mjs';
import { resolveOrderCommit, resolveRefArg } from './verify-refs.mjs';

export const WHO = ['executor', 'director', 'owner'];
export const EMPTY_OK = '--empty-ok';

const git = (root, args) => spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
const read = (root, file) => {
  const p = resolve(root, file);
  return existsSync(p) ? readFileSync(p, 'utf8').replace(/^﻿/, '').replace(/\r\n/g, '\n') : null;
};
// The shape every check returns: { ok, lines, who, fix } (fix: the one line that says what the `who` does).
const pass = (...lines) => ({ ok: true, lines, who: null, fix: null });
const fail = (who, fix, ...lines) => ({ ok: false, lines, who, fix });
// Nothing to check: the input is missing or empty and the order did not say that is expected.
const nothing = (what, who = 'executor', fix) => fail(who, fix ?? `give the check something to check: ${what}`, `nothing to check: ${what}`);

// ---------- glob ----------
const globRe = (g) => new RegExp(`^${g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\u0000/g, '.*')}$`);
const matches = (globs, file) => globs.some((g) => globRe(g).test(file));

// ---------- changed-tests helpers ----------
export const isTestFile = (f) => /(^|\/)tests?\//.test(f) && /\.(test|spec)\.[cm]?[jt]sx?$/.test(f);
const TEST_START = /^[ \t]*(?:test|it|describe)(\.skip|\.todo|\.only)?\(\s*(['"`])((?:\\.|(?!\2).)*)\2/;
const ASSERT = /\b(?:assert(?:\.\w+)?|expect|t\.assert|t\.\w+)\s*\(|\.(?:equal|deepEqual|match|ok|throws|rejects|strictEqual|notEqual|doesNotMatch)\(/;
// { name -> { skipped, asserts: [normalised assertion lines], body } } for the tests of one file's text.
// ORD-0059 part 1 (OBS-259): `data` holds the other lines of a test body (a list of accepted values, a fixture value) and
// `outside` the lines of the file that belong to no test (a module-level list); blank lines, comments and lines of only
// punctuation are not data. `parseTests(text).outside` is attached to the returned map.
const isNoise = (t) => !t || /^(?:\/\/|\/\*|\*)/.test(t) || /^[\s\]\[(){};,]*$/.test(t);
const indentOf = (l) => l.length - l.trimStart().length;
export function parseTests(text) {
  const out = new Map();
  const outside = [];
  const lines = String(text ?? '').replace(/\r\n/g, '\n').split('\n');
  let cur = null;
  let indent = 0;
  const close = () => { if (cur) { let n = cur.name; for (let k = 2; out.has(n); k++) n = `${cur.name} #${k}`; out.set(n, cur); } cur = null; };
  for (const l of lines) {
    const t = l.trim();
    const m = TEST_START.exec(l);
    if (m && !/^[ \t]*describe\(/.test(l)) {
      close();
      cur = { name: m[3], skipped: m[1] === '.skip' || m[1] === '.todo' || /\bskip\s*:\s*(true|['"`])/.test(l), asserts: [], body: [], data: [] };
      indent = indentOf(l);
      if (ASSERT.test(l)) cur.asserts.push(t.replace(/\s+/g, ' '));
      if (/\)\s*;?\s*$/.test(t) && !/[{(,]\s*$|=>\s*$/.test(t)) close(); // a test written on one line
      continue;
    }
    if (!cur) { if (!isNoise(t)) outside.push(t.replace(/\s+/g, ' ')); continue; }
    cur.body.push(t);
    if (/\bskip\s*:\s*(true|['"`])/.test(l)) cur.skipped = true;
    if (ASSERT.test(l)) cur.asserts.push(t.replace(/\s+/g, ' '));
    else if (!isNoise(t)) cur.data.push(t.replace(/\s+/g, ' '));
    if (t && indentOf(l) <= indent && /^[})\]]/.test(t)) close(); // the closing line of the test
  }
  close();
  out.outside = outside;
  return out;
}

// The lines of `oldLines` that are not in `newLines` (counting repeats).
function missingLines(oldLines, newLines) {
  const have = [...newLines];
  const gone = [];
  for (const x of oldLines) { const i = have.indexOf(x); if (i === -1) gone.push(x); else have.splice(i, 1); }
  return gone;
}

// The tests whose expected result changed between two texts of one file: [{ test, why }].
export function changedTestsOf(oldText, newText, file = 'the file') {
  const a = parseTests(oldText);
  const b = parseTests(newText);
  const out = [];
  const newByBody = new Map([...b].map(([n, t]) => [t.body.join('\n'), n]));
  for (const [name, t] of a) {
    const n = b.get(name);
    if (!n) {
      const moved = newByBody.get(t.body.join('\n'));
      out.push({ test: name, why: moved ? `renamed to "${moved}"` : 'removed' });
      continue;
    }
    if (n.skipped && !t.skipped) { out.push({ test: name, why: 'skipped' }); continue; }
    const gone = missingLines(t.asserts, n.asserts);
    if (gone.length) { out.push({ test: name, why: `${gone.length} assertion(s) removed or changed` }); continue; }
    const goneData = missingLines(t.data, n.data);
    if (goneData.length) out.push({ test: name, why: `${goneData.length} data line(s) removed or changed` });
  }
  for (const x of missingLines(a.outside, b.outside)) out.push({ test: `(data of ${file}) ${x.slice(0, 60)}`, why: 'line outside the tests removed or changed' });
  return out;
}

// ---------- the checks ----------
// Each takes ({ root, args (positional), opts }) and returns { ok, lines, who, fix }.
const emptyOk = (opts) => opts[EMPTY_OK.slice(2)] === true;

function checkPaths({ root, args: [id], opts }) {
  if (!id || typeof opts.from !== 'string' || typeof opts.allow !== 'string') return usage('paths <order ID> --from <commit> --allow <glob,glob,…> [--to <commit>]');
  let from;
  let to;
  try { // ORD-0075: --from {order_placed} (and {order_commit}) are resolved here, as in a verify file
    from = resolveRefArg(root, id, opts.from);
    to = typeof opts.to === 'string' ? resolveRefArg(root, id, opts.to) : resolveOrderCommit(root, id) ?? 'HEAD';
  } catch (x) { return fail('executor', `${x.code}: run the order's placement and commit first`, `paths: ${x.code} ${x.message}`); }
  const d = git(root, ['diff', '--name-only', `${from}..${to}`]);
  if (d.status !== 0) return fail('executor', `the range ${from}..${to} does not exist: pass a commit that does`, `paths: git could not read the range ${from}..${to}`);
  const files = d.stdout.split('\n').filter(Boolean);
  if (!files.length && !emptyOk(opts)) return nothing(`no file changed between ${from} and ${to}`);
  const allow = String(opts.allow).split(',').map((s) => s.trim()).filter(Boolean);
  // The log and the director files of other orders are always allowed (OBS-224).
  const always = ['.analucia/events.jsonl', `.analucia/evidence/${id}/**`, '.analucia/orders/**', '.analucia/amendments/**', '.analucia/verify/**', '.analucia/rollback/**', '.analucia/asks/**', '.analucia/director.lock', '.analucia/drafts/**'];
  const extra = files.filter((f) => !matches([...allow, ...always], f));
  if (extra.length) return fail('executor', 'undo the change to each file listed, or ask the director to widen the scope with an amendment', ...extra.map((f) => `  - ${f}`), `paths: ${extra.length} file(s) outside the allowed paths`);
  return pass(`paths: ok (${files.length} file(s), all inside the allowed paths)`);
}

function checkTrailer({ root, args: [id], opts }) {
  if (!id || typeof opts.from !== 'string') return usage('trailer <order ID> --from <commit>');
  let r;
  try { r = trailerCheck(root, id, { from: opts.from }); } catch (x) { return fail('executor', 'commit the work of the order with its trailer line "Analucia-Order: <ID>"', `nothing to check: ${x.code ? `${x.code} ` : ''}${x.message}`); }
  if (!r.commits && !emptyOk(opts)) return nothing(`no commit in the range after ${opts.from}`);
  if (r.problems.length) return fail('executor', `amend nothing: add the trailer line "Analucia-Order: ${id}" to the commits listed in a new commit message note, or ask the director`, ...r.problems.map((p) => `  - ${p}`), `trailer: ${r.problems.length} of ${r.commits} commit(s) change code without the trailer of ${id}`);
  return pass(`trailer: ok (${r.commits} commit(s); ${r.code} change code and carry the trailer of ${id})`);
}

function checkReportLine({ root, args: [file, pattern], opts }) {
  if (!file || !pattern) return usage('report-line <file> "<regular expression of one line>" [--empty-ok]');
  const body = read(root, file);
  if (body === null) return nothing(`the file ${file} is not there`);
  let re;
  try { re = new RegExp(pattern, 'u'); } catch { return fail('director', 'fix the pattern of the check in the verify file', `report-line: ${JSON.stringify(pattern)} is not a regular expression`); }
  const hits = body.normalize('NFC').split('\n').filter((l) => re.test(l));
  if (!hits.length) return emptyOk(opts) ? pass(`report-line: ok (no line matches ${re}; ${EMPTY_OK} says that is expected)`) : nothing(`no line of ${file} matches ${re}`, 'executor', `write the line the pattern ${re} asks for in ${file}`);
  return pass(`report-line: ok (${hits.length} line(s) of ${file} match ${re})`);
}

function checkText({ root, args: [mode, file, text], opts }) {
  if (!['has', 'lacks'].includes(mode) || !file || text === undefined) return usage('text has|lacks <file> "<text>" [--ignore-case] [--empty-ok]');
  const body = read(root, file);
  if (body === null) return nothing(`the file ${file} is not there`);
  if (!body.trim() && !emptyOk(opts)) return nothing(`the file ${file} is empty`);
  const r = textCheck(root, mode, file, text, { ignoreCase: opts['ignore-case'] === true });
  return r.ok ? pass(r.line) : fail('executor', mode === 'has' ? `write the text in ${file}` : `take the text out of ${file}`, r.line);
}

export function sectionBody(body, heading) {
  const lines = body.split('\n');
  const i = lines.findIndex((l) => l.trim() === heading.trim());
  if (i === -1) return null;
  const level = /^#+/.exec(heading.trim())?.[0].length ?? 2;
  const out = [];
  for (const l of lines.slice(i + 1)) { const h = /^(#+)\s/.exec(l); if (h && h[1].length <= level) break; out.push(l); }
  return out.join('\n').trim();
}

function checkReportSection({ root, args: [file, heading], opts }) {
  if (!file || !heading) return usage('report-section <file> "<## heading>" [--empty-ok]');
  const body = read(root, file);
  if (body === null) return nothing(`the file ${file} is not there`);
  const s = sectionBody(body, heading);
  if (s === null) return fail('executor', `add the section "${heading}" to ${file}`, `report-section: ${file} has no section ${JSON.stringify(heading)}`);
  if (!s && !emptyOk(opts)) return nothing(`the section ${JSON.stringify(heading)} of ${file} is empty`, 'executor', `write the body of the section "${heading}"`);
  return pass(`report-section: ok (${JSON.stringify(heading)} has ${s.split('\n').filter(Boolean).length} line(s))`);
}

function checkSuite({ root, args: [id], opts }) {
  if (!id) return usage('suite <order ID>');
  let run;
  // ORD-0077 (OBS-379): the same code, command and baseline as a passing record of this order: it is not run again.
  const identity = suiteIdentity(root, id);
  const code = identity ? codeIdentity(root) : null;
  const reused = opts.fresh === true ? null : reusableSuiteCall(root, id, identity);
  const suiteEnded = reused ? () => {} : watchSuite(root, id); // ORD-0071 part 3 (OBS-283): a background call says its own end
  try { run = reused ?? runProjectTests(root); } catch (x) {
    if (x.output !== undefined) writeSuiteLog(root, id, x.output);
    return nothing(`the project's tests wrote no result (${x.message})`, 'executor', 'make the project test command run and write its result');
  } finally {
    suiteEnded();
  }
  if (!run.ran) return nothing('the project tests ran no test');
  const failing = Object.entries(run.tests).filter(([, s]) => s === 'fail').map(([n]) => n);
  // ORD-0067 part 2: the whole output goes to a file; what is printed is a short summary and at most 20 failing names.
  const log = reused ? suiteLogRel(id) : writeSuiteLog(root, id, run.output);
  const file = join(root, baselineRel(id));
  const before = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).tests : null;
  const fig = suiteFigures(run, before);
  // ORD-0084 (OBS-380): the five figures are always printed; a test of the baseline that did not run is named, never silent.
  const figures = [`suite: ran ${fig.ran}, passed ${fig.passed}, failed ${fig.failed}, skipped ${fig.skipped}, absent from the baseline ${fig.absent.length}`];
  const lines = reused
    ? [`suite: reused from ${run.reused} (same code, command and baseline), not run again`, `suite: ${run.ran} test(s) recorded, ${failing.length} failing`, ...figures]
    : [`suite: ${run.ran} test(s) ran, ${failing.length} failing`, ...figures, ...durationLines(run.ms, run.slowest ?? []), `suite: whole output in ${log}`];
  const named = (label, names) => [...names.slice(0, SUITE_NAMES).map((n) => `  ${label}: ${n}`), ...(names.length > SUITE_NAMES ? [`  and ${names.length - SUITE_NAMES} more in ${log}`] : [])];
  if (!reused) recordSuiteCall(root, id, run, { identity, code }); // ORD-0060: a report may only state the total of a call that is recorded; ORD-0084: a cut call is recorded as cut, never reusable
  if (run.complete !== true) return fail('executor', 'run the suite again until it ends: a cut run is not a pass', ...lines, `suite: the run was cut: ${run.cut}`, 'suite: a cut run counts as failed and nothing of it is reused');
  if (before) {
    const c = compareTests(before, run.tests);
    const removed = removedTests(root, id);
    const gone = c.missing.filter((n) => !removed.has(n));
    if (c.worse.length || gone.length) return fail('executor', 'fix each test listed as WORSE: it passed before the order (or name a test the order removed in the report as "REMOVED: <name>")', ...lines, ...named('WORSE: passed in the baseline, fails now', c.worse), ...named('WORSE: in the baseline, did not run', gone), `suite: ${c.worse.length + gone.length} test(s) went from passing to failing or are absent`);
    if (failing.every((n) => before[n] === 'fail')) return pass(...lines, `suite: ok (${run.ran} test(s) now, none went from passing to failing)`);
  }
  if (failing.length) return fail('executor', 'fix the first failing test named below', ...lines, ...named('FAILING', failing));
  return pass(...lines, 'suite: ok');
}
// ORD-0084: the tests the order removed, named in its report on a line "REMOVED: <full test name>".
function removedTests(root, id) {
  const body = read(root, `.analucia/evidence/${id}/report.md`) ?? '';
  return new Set([...body.matchAll(/^\s*(?:[-*]\s*)?REMOVED:\s*(.+?)\s*$/gm)].map((m) => m[1]));
}
const SUITE_NAMES = 20;

// ORD-0082 part 1 (OBS-301): the SHA-256 of a file equals the first token of a hash file, ignoring `*`, spaces and CRLF.
function checkFileHash({ root, args: [file, hashFile] }) {
  if (!file || !hashFile) return usage('file-hash <file> <hash-file>');
  const r = compareFileHash(root, file, hashFile);
  switch (r.state) {
    case 'nofile': return nothing(`the file ${file} is not there`);
    case 'nohashfile': return nothing(`the hash file ${hashFile} is not there`);
    case 'empty': return nothing(`the hash file ${hashFile} is empty`);
    case 'malformed': return fail('director', `fix the hash file ${hashFile}: its first token must be 64 hexadecimal digits`, `file-hash: the first token of ${hashFile} is not a SHA-256 (${JSON.stringify(r.token)})`);
    case 'different': return fail('executor', `restore ${file} to the file the hash was taken from, or ask the director`, `file-hash: ${file} has ${r.actual}, ${hashFile} says ${r.stated}`);
    default: return pass(`file-hash: ok (${file} has the SHA-256 stated in ${hashFile})`);
  }
}

function checkPushed({ root, args: [id], opts }) {
  if (!id || typeof opts.branch !== 'string') return usage('pushed <order ID> --branch <branch>');
  const sha = resolveOrderCommit(root, id);
  if (!sha) return nothing(`no commit carries the trailer "Analucia-Order: ${id}"`, 'executor', `commit the work with the trailer line "Analucia-Order: ${id}"`);
  const ref = `refs/remotes/origin/${opts.branch}`;
  if (git(root, ['rev-parse', '--verify', '-q', ref]).status !== 0) return fail('executor', `push the branch: git push -u origin ${opts.branch}`, `pushed: origin/${opts.branch} does not exist here`);
  const ok = git(root, ['merge-base', '--is-ancestor', sha, ref]).status === 0;
  return ok ? pass(`pushed: ok (origin/${opts.branch} carries ${sha.slice(0, 7)})`) : fail('executor', `push the branch again: git push origin ${opts.branch}`, `pushed: origin/${opts.branch} does not carry ${sha.slice(0, 7)}`);
}

function checkPublicMain({ root, opts }) {
  const { main, release, previous } = opts;
  if (typeof main !== 'string' || typeof release !== 'string' || typeof previous !== 'string') return usage('public-main --main <public main commit> --release <release commit> --previous <previous public main>');
  const sha = (r) => { const x = git(root, ['rev-parse', '--verify', '-q', `${r}^{commit}`]); return x.status === 0 ? x.stdout.trim() : null; };
  const [m, r, p] = [sha(main), sha(release), sha(previous)];
  const unknown = [['--main', main, m], ['--release', release, r], ['--previous', previous, p]].filter((x) => !x[2]);
  if (unknown.length) return nothing(`${unknown.map((x) => `${x[0]} ${x[1]}`).join(', ')} is not a commit here (fetch the public repository first)`, 'executor', 'fetch the public repository so its commits are here');
  const tree = (c) => git(root, ['rev-parse', `${c}^{tree}`]).stdout.trim();
  if (tree(m) !== tree(r)) return fail('owner', 'merge the release branch in the public repository so its main has the tree of the release commit', `public-main: the tree of public main (${m.slice(0, 7)}) is not the tree of the release commit (${r.slice(0, 7)})`);
  const parents = git(root, ['rev-list', '--parents', '-n', '1', m]).stdout.trim().split(' ').slice(1);
  if (!parents.includes(p)) return fail('owner', 'the previous public main must be a parent of the new one: merge the release branch, do not replace main', `public-main: the previous public main ${p.slice(0, 7)} is not a parent of ${m.slice(0, 7)}`);
  return pass(`public-main: ok (${m.slice(0, 7)} has the tree of ${r.slice(0, 7)} and the previous main as a parent: a squash, a merge or a rebase of one commit all pass)`);
}

function checkInstalledVersion({ args: [version], opts }) {
  if (!version) return usage('installed-version <version>');
  const entries = pluginInstall(typeof opts['config-dir'] === 'string' ? opts['config-dir'] : undefined).entries;
  if (!entries.length) return nothing('Claude Code lists no installed copy of the plugin', 'owner', 'update the plugin with the ACTUALIZAR launcher');
  const have = [...new Set(entries.map((e) => e.version).filter(Boolean))];
  return have.includes(version) ? pass(`installed-version: ok (${version} is installed)`) : fail('owner', 'update the plugin with the ACTUALIZAR launcher', `installed-version: installed ${have.join(', ') || 'no version'}, expected ${version}`);
}

async function checkLive({ args: [url], opts }) {
  if (!url || (opts.expect === undefined && opts.total === undefined && opts.base === undefined)) return usage('live <url> --expect "<text or /pattern/>" [--total <n> --base <n>] [--placeholder-ok]');
  const number = (k) => (opts[k] === undefined ? undefined : Number(String(opts[k]).replace(/[.,](?=\d{3}\b)/g, '')));
  const r = await liveCheck({ url, expect: opts.expect, total: number('total'), base: number('base'), placeholderOk: opts['placeholder-ok'] === true });
  return r.ok ? pass(...r.lines) : fail('executor', 'publish the change, then run the check again against the page it names', ...r.lines);
}

function checkSmoke({ root, args: [id], opts }) {
  if (!id) return usage('smoke <order ID> [--empty-ok]');
  const r = smokeCheck(root, id);
  if (r.ok && !r.screens.length) return emptyOk(opts) ? pass(`smoke: ok (${id} has no "screens" key; ${EMPTY_OK} says that is expected)`) : nothing(`${id} has no "screens" key`, 'director', 'the order must list its screens, or the check must carry --empty-ok');
  return r.ok ? pass(`smoke: ok (${r.screens.length} screen/button(s))`) : fail('executor', 'take the screenshot and write the line of smoke.md for each problem', ...r.problems.map((p) => `  - ${p}`));
}

// Only the last cell of the rows of a markdown table changed, against a snapshot of the file.
function checkLabCells({ root, args: [file], opts }) {
  if (!file || typeof opts.snapshot !== 'string') return usage('lab-cells <file> --snapshot <file>');
  const now = read(root, file);
  const was = read(root, opts.snapshot);
  if (now === null || was === null) return nothing(`${now === null ? file : opts.snapshot} is not there`);
  const rows = (t) => t.split('\n');
  const a = rows(was);
  const b = rows(now);
  const table = b.filter((l) => /^\s*\|.*\|\s*$/.test(l));
  if (!table.length && !emptyOk(opts)) return nothing(`${file} has no table row`);
  if (a.length !== b.length) return fail('executor', 'restore the lines added or removed: only last cells may change', `lab-cells: ${file} has ${b.length} line(s), the snapshot ${a.length}`);
  const bad = [];
  a.forEach((l, i) => {
    if (l === b[i]) return;
    const isRow = /^\s*\|.*\|\s*$/.test(l) && /^\s*\|.*\|\s*$/.test(b[i]);
    const cells = (x) => x.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
    const [ca, cb] = isRow ? [cells(l), cells(b[i])] : [[], []];
    const same = isRow && ca.length === cb.length && ca.slice(0, -1).every((c, k) => c === cb[k]);
    if (!same) bad.push(`  - line ${i + 1}`);
  });
  return bad.length ? fail('executor', 'restore every cell except the last of each row', ...bad, `lab-cells: ${bad.length} line(s) changed more than the last cell`) : pass(`lab-cells: ok (only last cells changed in ${table.length} row(s))`);
}

// A line whose numbers add up: the first number is the sum of the rest ("12 = 5 + 7", "Total: 12 (5 + 7)").
function checkCounts({ root, args: [file, pattern], opts }) {
  if (!file || !pattern) return usage('counts <file> "<regular expression of the line>" [--empty-ok]');
  const body = read(root, file);
  if (body === null) return nothing(`the file ${file} is not there`);
  const re = new RegExp(pattern, 'u');
  const lines = body.split('\n').filter((l) => re.test(l));
  if (!lines.length) return emptyOk(opts) ? pass('counts: ok (no line; --empty-ok)') : nothing(`no line of ${file} matches ${re}`, 'executor', `write the counts line in ${file}`);
  const bad = lines.filter((l) => {
    const n = (l.replace(re, (m) => m).match(/\d+/g) ?? []).map(Number);
    return n.length < 2 || n[0] !== n.slice(1).reduce((x, y) => x + y, 0);
  });
  return bad.length ? fail('executor', 'correct the numbers so the first is the sum of the others', ...bad.map((l) => `  - ${l.trim()}`), `counts: ${bad.length} line(s) whose numbers do not add up`) : pass(`counts: ok (${lines.length} line(s) add up)`);
}

// Changed test expectations: the tests the order removed, renamed, skipped or whose assertions it changed.
export function changedTests(root, id, { from, to } = {}) {
  from = resolveRefArg(root, id, from); // ORD-0075: {order_placed} resolves here too (RuleError when it cannot)
  const end = to ?? resolveOrderCommit(root, id) ?? 'HEAD';
  const d = git(root, ['diff', '--name-status', '--no-renames', `${from}..${end}`, '--', '*.mjs', '*.js', '*.cjs', '*.ts']);
  if (d.status !== 0) return { error: `git could not read the range ${from}..${end}`, items: [] };
  const items = [];
  for (const row of d.stdout.split('\n').filter(Boolean)) {
    const [st, f] = row.split('\t');
    if (!isTestFile(f)) continue;
    const old = st === 'A' ? '' : git(root, ['show', `${from}:${f}`]).stdout;
    const cur = st === 'D' ? '' : git(root, ['show', `${end}:${f}`]).stdout;
    if (st === 'A') continue;
    for (const c of changedTestsOf(old, cur, f)) items.push({ file: f, ...c });
  }
  return { items, from, to: end };
}

function checkChangedTests({ root, args: [id], opts }) {
  if (!id || typeof opts.from !== 'string') return usage('changed-tests <order ID> --from <commit> [--report <file>]');
  let r;
  try { r = changedTests(root, id, { from: opts.from }); } catch (x) { return nothing(`${x.code ? `${x.code} ` : ''}${x.message}`, 'executor', `${x.code}: place the order and commit its work first`); }
  if (r.error) return nothing(r.error, 'executor', 'pass a --from commit that exists');
  const rel = typeof opts.report === 'string' ? opts.report : `.analucia/evidence/${id}/report.md`;
  const body = read(root, rel);
  const lines = r.items.map((i) => `  - ${i.file}: "${i.test}" (${i.why})`);
  if (!r.items.length) return pass('changed-tests: ok (no test was removed, renamed or skipped, and no assertion changed)');
  if (body === null) return fail('executor', `write ${rel} with the section "## Tests whose expected result changed"`, ...lines, `changed-tests: ${r.items.length} test(s) changed and there is no report`);
  const sec = sectionBody(body, '## Tests whose expected result changed');
  if (sec === null || !sec) return fail('executor', 'write, in that section, one line per test with why the old expectation was wrong', ...lines, `changed-tests: ${r.items.length} test(s) changed and the report section is ${sec === null ? 'missing' : 'empty'}`);
  const secLines = sec.split('\n');
  // ORD-0059 part 1: a title is matched as printed (with the backslash before an apostrophe) and as written (without it).
  const unesc = (s) => s.replace(/\\(.)/g, '$1');
  const names = (l, t) => (l.includes(t) ? l.replace(t, '') : unesc(l).includes(unesc(t)) ? unesc(l).replace(unesc(t), '') : null);
  const unnamed = r.items.filter((i) => !secLines.some((l) => { const rest = names(l, i.test); return rest !== null && rest.trim().length > 10; }));
  return unnamed.length
    ? fail('executor', 'add to the report section a line with the name of each test below and why its old expectation was wrong; if it was not wrong, restore the test', ...unnamed.map((i) => `  - ${i.file}: "${i.test}" (${i.why})`), `changed-tests: ${unnamed.length} of ${r.items.length} changed test(s) are not named in the report`)
    : pass(`changed-tests: ok (${r.items.length} changed test(s), each named in the report)`);
}

const usage = (u) => ({ ok: false, usage: true, lines: [`usage: aos check ${u}`], who: null, fix: null });

export const CHECKS = {
  paths: [checkPaths, 'only the allowed paths changed'],
  trailer: [checkTrailer, 'every code commit carries the trailer of the order'],
  'report-line': [checkReportLine, 'a line of a file by pattern, UTF-8 safe'],
  text: [checkText, 'a text is in (has) or not in (lacks) a file, UTF-8 safe'],
  'report-section': [checkReportSection, 'a section with a body'],
  suite: [checkSuite, 'the project tests, not worse than the baseline'],
  'file-hash': [checkFileHash, 'the SHA-256 of a file equals the one in a hash file (a * and CRLF are ignored)'],
  pushed: [checkPushed, 'the branch carries the order commit'],
  'public-main': [checkPublicMain, 'the public main has the tree of the release commit'],
  'installed-version': [checkInstalledVersion, 'the plugin version installed'],
  live: [checkLive, 'what a published page says'],
  smoke: [checkSmoke, 'a screenshot and a line per screen'],
  'lab-cells': [checkLabCells, 'only the last cells of a table changed'],
  counts: [checkCounts, 'a line whose numbers add up'],
  'changed-tests': [checkChangedTests, 'changed test expectations are named in the report'],
};
export const CHECK_NAMES = Object.keys(CHECKS);

// Runs one check by name: { ok, lines, who, fix, name }. Exit codes: 0 ok, 1 failed, 2 usage.
export async function runCheck(root, name, args, opts) {
  const entry = CHECKS[name];
  if (!entry) return { ok: false, usage: true, name, lines: [`aos check: no check named "${name}". Names: ${CHECK_NAMES.join(', ')}`], who: null, fix: null };
  const r = await entry[0]({ root, args, opts });
  return { name, ...r };
}

// The line a failed check prints: who fixes it, in one line.
export const whoLine = (r) => (r.ok || r.usage ? null : `who fixes it: ${r.who ?? 'executor'}: ${r.fix ?? 'read the lines above'}`);

// The library checks a verify file runs with the flag `--empty-ok`: FIRMAR shows each before the typed PLACE.
export function emptyOkFlags(verifyText) {
  let v;
  try { v = JSON.parse(verifyText); } catch { return []; }
  return [...(v.preflight ?? []), ...(v.checks ?? [])].filter((c) => /\bcheck\b.*--empty-ok\b/.test(String(c?.run ?? ''))).map((c) => c.name);
}
