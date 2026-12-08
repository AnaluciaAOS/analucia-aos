// ORD-0050 part 1 (OBS-218, OBS-225, OBS-226, OBS-239, OBS-240, OBS-241, OBS-244): the executor's lane, as locks.
//   1. the PreToolUse hook refuses, for a session declared executor, a write in .analucia/drafts/ and a shell command
//      that writes a project file (sed -i, a redirection of echo/cat/printf, a here-doc to a file);
//   2. ONE function, `finishLocks`, that `aos run finish` calls: each refusal names the one thing to do and none of
//      them records anything, so no attempt is consumed;
//   3. `ownerCommandProblem`: a report never asks the owner to run a command (also used by `aos report check`).
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { halfPlacedChange } from './half-placed.mjs';
import { insteadOf, ownerCommandProblem } from './owner-steps.mjs';
import { decisionsProblem, reviewState } from './review.mjs';
import { RuleError } from './state.mjs';
import { readLog } from './log.mjs';

// ---------- 1. The hook ----------

// True when the latest role this session declared is executor.
export function declaredExecutor(root, session, events) {
  if (!session) return false;
  let list = events;
  if (!list) {
    try { list = readLog(root).events; } catch { return false; }
  }
  const mine = list.filter((e) => e.type === 'role.declared' && e.agent?.session === session);
  return mine.at(-1)?.payload?.role === 'executor';
}

const HARMLESS = /\d*>&\d+|&>\s*\/dev\/null|\d?>\s*\/dev\/null|\|\s*Out-Null|\d?>\s*\$null/gi;
const HEREDOC = /(<<-?\s*(['"]?)([A-Za-z_][\w-]*)\2)([^\n]*)\n[\s\S]*?\n\3(?=\s|$)/g;
const REDIRECT = /(?:^|[^<>=-])\d?>{1,2}\|?\s*("[^"]*"|'[^']*'|[^\s;|&()<>]+)/g;
const WRITES_TEXT = /\b(?:echo|cat|printf)\b|<<-?\s*['"]?[A-Za-z_]/;
const POWERSHELL_WRITE = /\b(?:Set-Content|Add-Content|Out-File)\b/i;

const asPosix = (p) => p.replace(/\\/g, '/').replace(/^\/([a-zA-Z])\//, (m, d) => `${d}:/`);
function insideRoot(root, p) {
  const q = asPosix(String(p).replace(/^["']|["']$/g, ''));
  if (!q || q === '/dev/null' || /^\$null$/i.test(q) || /^nul$/i.test(q)) return null;
  const abs = resolve(isAbsolute(q) ? q : join(root, q)).replace(/\\/g, '/');
  const base = resolve(root).replace(/\\/g, '/').replace(/\/$/, '');
  const same = process.platform === 'win32' ? (a, b) => a.toLowerCase().startsWith(`${b.toLowerCase()}/`) : (a, b) => a.startsWith(`${b}/`);
  return same(abs, base) ? abs.slice(base.length + 1) : null;
}

// The project files a shell command would write by hand, or [] (the targets, for the message).
export function shellWritesProject(root, command) {
  const raw = String(command ?? '');
  const cmd = raw.replace(HARMLESS, ' ');
  const bodyless = cmd.replace(HEREDOC, '<<EOF$4');
  const hits = new Set();
  if (WRITES_TEXT.test(raw) || POWERSHELL_WRITE.test(raw)) {
    for (const m of bodyless.matchAll(REDIRECT)) {
      const rel = insideRoot(root, m[1]);
      if (rel) hits.add(rel);
    }
  }
  if (/\b(?:sed|perl)\b[^|;&\n]*\s-[a-zA-Z]*i/.test(bodyless)) {
    for (const w of bodyless.split(/[\s'"`;|&()<>,=]+/)) {
      if (!w || w.startsWith('-')) continue;
      const rel = insideRoot(root, w);
      if (rel && existsSync(join(root, rel))) hits.add(rel);
    }
    if (!hits.size && !/\s\/?[A-Za-z]:?\/|\s\/tmp\//.test(bodyless)) hits.add('(a file of the project, by sed -i)');
  }
  // ORD-0051 part 6 item 7 (OBS-252): the same lock covers the interpreters. A one-line program that writes (python -c,
  // py -c, node -e, perl -e, ruby -e), tee, and the PowerShell cmdlets Set-Content, Add-Content and Out-File. A read by
  // the same programs is allowed.
  if (ONE_LINER.test(bodyless) && WRITE_CALL.test(bodyless)) hits.add('(a file of the project, by a one-line program)');
  if (/(?:^|[\s|;&(])(?:tee|Tee-Object)\b/i.test(bodyless) || POWERSHELL_WRITE.test(bodyless)) {
    const words = bodyless.split(/[\s'"`;|&()<>,=]+/).filter((w) => w && !w.startsWith('-'));
    const inside = words.map((w) => insideRoot(root, w)).filter((rel) => rel && (existsSync(join(root, rel)) || /\.\w{1,6}$/.test(rel)));
    for (const rel of inside) hits.add(rel);
    if (!inside.length && !words.some((w) => isAbsolute(asPosix(w)) || /^\$?env:|^\$null$/i.test(w))) hits.add('(a file of the project, by tee or a PowerShell cmdlet)');
  }
  return [...hits];
}
const ONE_LINER = /\b(?:python3?|py|node|perl|ruby)(?:\.exe)?\s+(?:-[\w-]+\s+)*(?:-c|-e|--eval|-pe|-ne)\b/i;
const WRITE_CALL = /\b(?:writeFile(?:Sync)?|appendFile(?:Sync)?|write_text|write_bytes|rename(?:Sync)?|unlink(?:Sync)?|rmSync|copyFile(?:Sync)?|createWriteStream|os\.replace|shutil\.(?:copy|move))\b|\bopen\s*\([^)]*,\s*['"][^'"]*[wax+][^'"]*['"]|\bopen\s*\(?\s*\w*\s*,?\s*['"]\s*>|\.write\s*\(|\bFile\.(?:write|open)|\bIO\.write/i;

const DRAFTS = /^\.analucia\/drafts\//i;
const FILE_KEY = { Write: 'file_path', Edit: 'file_path', MultiEdit: 'file_path', NotebookEdit: 'notebook_path' };

// The message to block with, or null. Only a session declared executor is held.
export function laneRefusal(root, input = {}, relativeTo = (p) => insideRoot(root, p)) {
  const session = typeof input.session_id === 'string' ? input.session_id : null;
  if (!declaredExecutor(root, session)) return null;
  const tool = input.tool_name ?? '';
  const ti = input.tool_input ?? {};
  if (FILE_KEY[tool]) {
    const rel = relativeTo(ti[FILE_KEY[tool]]);
    if (rel && DRAFTS.test(rel)) {
      return `Analucia: blocked ${tool} on ${rel}: E_EXECUTOR_LANE drafts are written by the director, never by an executor. `
        + 'Put what you found in the report of the order as pending (a finding), and finish the run; the director decides.';
    }
    return null;
  }
  if (tool === 'Bash' || tool === 'PowerShell') {
    const hits = shellWritesProject(root, ti.command);
    if (hits.length) {
      return `Analucia: blocked ${tool} writing ${hits.join(', ')}: E_EXECUTOR_LANE a project file is written only with the Write or Edit tool, never with sed -i, a redirection of echo, cat or printf, a here-doc, a one-line program (python -c, node -e, perl -e, ruby -e), tee or Set-Content, Add-Content, Out-File. `
        + 'Use Write or Edit (a scratch file outside the project is allowed).';
    }
  }
  return null;
}

// ---------- 2. The locks of `aos run finish` ----------

const git = (root, args) => spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', timeout: 60000 });
const isGit = (root) => git(root, ['rev-parse', '--is-inside-work-tree']).stdout.trim() === 'true';

// The order's branch has commits that origin does not have (null when there is no git or no origin).
export function unpushedProblem(root) {
  if (!isGit(root)) return null;
  if (git(root, ['remote']).stdout.split('\n').map((s) => s.trim()).filter(Boolean).indexOf('origin') === -1) return null;
  const branch = git(root, ['rev-parse', '--abbrev-ref', 'HEAD']).stdout.trim();
  if (!branch || branch === 'HEAD') return null;
  const remote = `refs/remotes/origin/${branch}`;
  const has = git(root, ['rev-parse', '--verify', '-q', remote]).status === 0;
  if (!has) return { code: 'E_RUN_UNPUSHED', message: `the branch ${branch} was never pushed to origin; push it (git push -u origin ${branch}) and finish again` };
  const n = Number(git(root, ['rev-list', '--count', `${remote}..HEAD`]).stdout.trim());
  return n > 0 ? { code: 'E_RUN_UNPUSHED', message: `the branch ${branch} has ${n} commit(s) that origin does not have; push it (git push origin ${branch}) and finish again` } : null;
}

// What is left uncommitted in the project: a tracked file changed or a new file that is not ignored; the log apart.
export function uncommittedFiles(root) {
  if (!isGit(root)) return [];
  const r = git(root, ['status', '--porcelain', '--untracked-files=all']);
  if (r.status !== 0) return [];
  return r.stdout.split('\n').filter(Boolean).map((l) => l.slice(3).replace(/^"|"$/g, '').replace(/ -> .*$/, ''))
    // ORD-0067 part 1 item 7: what a half-placed order left is not this run's to commit.
    .filter((p) => p !== '.analucia/events.jsonl' && !halfPlacedChange(root, p));
}

// The documents for the owner that the order names: `owner_review: [paths]` in its verify file, or an
// "aos review request <path>" line in the order or the verify file. `{id}` stands for the order's ID.
export function reviewDocsNamed(root, id) {
  const texts = [];
  for (const rel of [`.analucia/orders/${id}.md`, `.analucia/verify/${id}.json`]) {
    const p = join(root, rel);
    if (existsSync(p)) texts.push(readFileSync(p, 'utf8'));
  }
  const out = new Set();
  try {
    const vp = join(root, `.analucia/verify/${id}.json`);
    const v = JSON.parse(existsSync(vp) ? readFileSync(vp, 'utf8') : '{}');
    for (const p of Array.isArray(v.owner_review) ? v.owner_review : []) if (typeof p === 'string') out.add(p.split('{id}').join(id));
  } catch { /* a verify file that is not JSON is another check's refusal */ }
  for (const t of texts) {
    for (const m of t.matchAll(/review request\s+([^\s"'`)]+\.(?:md|markdown|txt|html))/g)) out.add(m[1].split('{id}').join(id).replace(/^\.\//, ''));
  }
  return [...out];
}

// The command the executor would ask the owner to run: a fenced block or a code span, in "## Para el dueño".
// ORD-0055 part 1 item 4: the one function lives in lib/owner-steps.mjs, where asks, review documents and the owner's
// line of `aos next` are read by it too.
export { ownerCommandProblem };

const lastOutcomeLine = (text) => {
  const last = String(text).replace(/\r\n/g, '\n').split('\n').filter((l) => l.trim()).at(-1) ?? '';
  return /^OUTCOME: (\S+)\s*$/.exec(last)?.[1] ?? null;
};

// Every lock of `aos run finish`, in order. Throws a RuleError that names the one thing to do; records nothing.
export function finishLocks(root, id, { outcome, evidence }) {
  let text = null;
  try { text = readFileSync(join(root, evidence), 'utf8'); } catch { /* a folder or not text: no report lines to compare */ }
  if (text !== null) {
    const said = lastOutcomeLine(text);
    if (said && said !== outcome) {
      throw new RuleError('E_OUTCOME_MISMATCH', `the report ${evidence} ends with "OUTCOME: ${said}" but the run is finished with --outcome ${outcome}: make the last line of the report and the outcome the same, then finish again. Nothing was recorded and no attempt was consumed`);
    }
    const command = ownerCommandProblem(text);
    if (command) {
      throw new RuleError('E_OWNER_COMMAND', `the section "## Para el dueño" of ${evidence} asks the owner to run a command (${JSON.stringify(command)}); his steps are launchers, clicks and words, never a command: ${insteadOf(command)}. Rewrite that line as what the owner decides or does with a click, then finish again. Nothing was recorded and no attempt was consumed`);
    }
  }
  const left = uncommittedFiles(root);
  if (left.length) {
    throw new RuleError('E_RUN_UNCOMMITTED', `${left.length} file(s) are left uncommitted: ${left.slice(0, 8).join(', ')}${left.length > 8 ? ', …' : ''}. Commit them with the order's trailer (or remove what is yours and not part of the order), push, then finish again. Nothing was recorded and no attempt was consumed`);
  }
  if (outcome === 'done') {
    const unpushed = unpushedProblem(root);
    if (unpushed) throw new RuleError(unpushed.code, `${unpushed.message}. Nothing was recorded and no attempt was consumed`);
  }
  const docs = reviewDocsNamed(root, id);
  if (docs.length) {
    const { events } = readLog(root);
    const requested = new Set(reviewState(root, events).filter((d) => d.requested && d.order === id).map((d) => d.path));
    for (const rel of docs) {
      if (/\.(md|markdown|txt)$/i.test(rel) && existsSync(join(root, rel))) {
        const problem = decisionsProblem(readFileSync(join(root, rel), 'utf8'));
        if (problem) throw new RuleError('E_REVIEW_DECISIONS', `${rel}: ${problem}. The owner would meet this at the signature: correct it now, then finish again. Nothing was recorded and no attempt was consumed`);
      }
    }
    if (outcome === 'done') {
      const missing = docs.filter((rel) => !requested.has(rel));
      if (missing.length) {
        throw new RuleError('E_REVIEW_NOT_REQUESTED', `the order names ${missing.length} document(s) for the owner that were never requested for review: ${missing.join(', ')}. Run "aos review request <path> --order ${id}" for each, then finish again. Nothing was recorded and no attempt was consumed`);
      }
    }
  }
}
