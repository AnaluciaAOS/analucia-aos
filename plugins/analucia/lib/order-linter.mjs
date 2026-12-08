// ORD-0051 part 1: the order linter (inside `aos drafts` and `aos amend`) and the library lock of verify files.
// Everything here returns sentences that say what to change, each starting with an error code like the other draft
// problems. No model call, no network, nothing written.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseFrontMatter } from './validate.mjs';
import { CHECK_NAMES } from './check-library.mjs';
import { allowedWay, denyMet, effectiveRules, profileMet } from './permissions.mjs';

export const TABLE_HEADING = '## If this fails, do this';
// The locks judge the orders written from this day on (like the other "since" rules): earlier orders are history.
export const LINT_SINCE = '2026-11-25';
const WHO = ['executor', 'director', 'owner'];

// ---------- verify file lock (item 2) ----------
// The commands a check of a not-yet-admitted order may run.
const READ_ONLY = new Set(['test', '[', 'true', 'false', 'echo', 'tr', 'wc', 'ls', 'sha256sum', 'exit', 'set', 'cd']);
const GIT_READ = new Set(['rev-parse', 'merge-base', 'diff', 'log', 'show', 'status', 'ls-files', 'cat-file', 'ls-remote', 'branch', 'rev-list', 'check-ignore', 'tag']);
const SHELL_SYNTAX = new Set(['for', 'do', 'done', 'if', 'then', 'fi', 'else', 'while', 'in']);

// The simple commands of a shell line: `$(…)` inside is its own command; pipes, && || ; split.
export function simpleCommands(run) {
  const out = [];
  const inner = [];
  const flat = String(run).replace(/\$\(([^()]*)\)/g, (_, c) => { inner.push(c); return ' X '; });
  for (const part of [flat, ...inner]) {
    for (const seg of part.split(/&&|\|\||;|\||\n/)) {
      let s = seg.trim().replace(/^(?:do|then|else|!)\s+/, '');
      s = s.replace(/^\w+=\S*\s+/, '');
      if (s) out.push(s);
    }
  }
  return out;
}

const isLibraryRun = (seg) => /\baos(?:\.mjs)?["']?\s+(?:check|text|trailer\s+check|live\s+check|smoke\s+check|report\s+check|tests\s+(?:baseline|compare|run)|validate|verify-log|check-roles|check-push|replaced\s+check|docs\s+check|tracked|sql\s+split|history|ids|status|drafts|preflight)\b/.test(seg);

// Why a command is refused, with the library check to use; null when allowed.
export function refusedCommand(seg) {
  const word = seg.split(/\s+/)[0].replace(/^["']|["']$/g, '');
  if (SHELL_SYNTAX.has(word)) return null;
  if (word === 'node' || word === 'npm' || word === 'npx') {
    if (isLibraryRun(seg) || /\bnode\s+(?:--[\w-]+(?:=\S+)?\s+)*--test\b/.test(seg) || /\bnpm\s+(?:run\s+)?test\b/.test(seg) || /release-guard/.test(seg)) return null;
    return `"${seg.slice(0, 60)}" is not a library check, the project's test command or a read-only command`;
  }
  if (word === 'git') {
    const sub = seg.split(/\s+/)[1];
    return GIT_READ.has(sub) ? null : `"git ${sub}" is not read-only`;
  }
  if (word === 'grep' || word === 'egrep') return 'a raw grep: use `aos check report-line <file> "<pattern>"` or `aos check text has <file> "<text>"`';
  if (['head', 'tail', 'cat', 'sed', 'awk'].includes(word)) return `a raw ${word}: use \`aos check report-line <file> "<pattern>"\` (or \`aos check text\`)`;
  if (READ_ONLY.has(word) || word === 'X') return null;
  return `"${word}" is not a library check, the project's test command or a read-only command`;
}

// Findings for the checks of a verify file: sentences. `kind`: the order's kind ('build' needs suite and changed-tests).
export function libraryProblems(verify, { kind } = {}) {
  const out = [];
  const checks = Array.isArray(verify?.checks) ? verify.checks : [];
  const all = [...(verify?.preflight ?? []).map((x, i) => [`preflight[${i}]`, x]), ...checks.map((x, i) => [`checks[${i}]`, x])];
  for (const [w, c] of all) {
    for (const seg of simpleCommands(String(c?.run ?? ''))) {
      const why = refusedCommand(seg);
      if (why) { out.push(`${w} ("${c?.name}"): ${why}. The library checks: ${CHECK_NAMES.join(', ')} (aos check --list)`); break; }
    }
  }
  if (kind === 'build') {
    const runs = checks.map((c) => String(c?.run ?? ''));
    if (!runs.some((r) => /\bcheck\s+suite\b/.test(r))) out.push('the verify file of a build order lacks the check `aos check suite <ID>` (the whole suite, one call, not worse than the baseline)');
    if (!runs.some((r) => /\bcheck\s+changed-tests\b/.test(r))) out.push('the verify file of a build order lacks the check `aos check changed-tests <ID> --from <base>` (changed test expectations are named in the report)');
  }
  return out;
}

// ---------- the order linter (item 6) ----------
export const partsOf = (order) => [...String(order).replace(/\r\n/g, '\n').matchAll(/^##\s+Part\s+(\d+)\b[^\n]*$/gm)].map((m) => ({ n: Number(m[1]), at: m.index, heading: m[0] }));

// The text of each `## Part N` section.
export function partSections(order) {
  const text = String(order).replace(/\r\n/g, '\n');
  return partsOf(text).map((p) => {
    const rest = text.slice(p.at + p.heading.length);
    const next = /^##\s/m.exec(rest);
    return { n: p.n, text: next ? rest.slice(0, next.index) : rest };
  });
}

// The rows of the table "If this fails, do this": [{ check, who, action }], or null when the order has no such table.
export function failureTable(order) {
  const text = String(order).replace(/\r\n/g, '\n');
  const i = text.indexOf(TABLE_HEADING);
  if (i === -1) return null;
  const rest = text.slice(i + TABLE_HEADING.length);
  const next = /^##\s/m.exec(rest);
  const body = next ? rest.slice(0, next.index) : rest;
  return body.split('\n').filter((l) => /^\s*\|/.test(l)).map((l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim()))
    .filter((c) => c.length >= 3 && !/^[-:\s]+$/.test(c[0]) && c[0].toLowerCase() !== 'check')
    .map(([check, who, action]) => ({ check, who: who.toLowerCase(), action }));
}

const ONLY_RETRY = /^(?:please\s+)?(?:just\s+)?(?:re-?\s?run|re-?try|run\s+(?:it\s+)?again|try\s+(?:it\s+)?again|retry|again|repeat)(?:\s+(?:the|this|that)\s+(?:check|command|test|run))?(?:\s+again)?\W*$/i;
export const normName = (s) => String(s).toLowerCase().replace(/\s+/g, ' ').trim();

// (a) a part with no check of its own, (b) the table, (c) denied commands, (d) preflight on a state a part changes.
export function lintOrder(orderText, verify, { where = 'the order', amendments = [], root = null } = {}) {
  const out = [];
  const order = String(orderText);
  const checks = Array.isArray(verify?.checks) ? verify.checks : [];
  for (const p of partsOf(order)) {
    if (!checks.some((c) => normName(c?.name).startsWith(`part ${p.n}:`))) out.push(`E_ORDER_LINT ${where}: Part ${p.n} has no check of its own in the verify file: name one "part ${p.n}: …" (a check is of a part when its name starts with "part ${p.n}:")`);
  }
  const table = failureTable(order);
  if (table === null) out.push(`E_ORDER_LINT ${where}: the order has no table "${TABLE_HEADING}" with one row per check: | Check | Who | Action | (who is executor, director or owner; the action says what changes before the next attempt)`);
  else {
    for (const c of checks) {
      const row = table.find((r) => normName(r.check) === normName(c?.name));
      if (!row) out.push(`E_ORDER_LINT ${where}: the table "${TABLE_HEADING}" has no row for the check "${c?.name}"`);
      else if (!WHO.includes(row.who)) out.push(`E_ORDER_LINT ${where}: the row of "${c?.name}" says who "${row.who}": it must be executor, director or owner`);
      else if (!row.action || ONLY_RETRY.test(row.action)) out.push(`E_ORDER_LINT ${where}: the row of "${c?.name}" only says to retry: it must say what changes before the next attempt`);
    }
  }
  out.push(...deniedCommandProblems([order, ...amendments], verify, where, { root }));
  out.push(...preflightStateProblems(order, verify, where));
  out.push(...rehearsalProblems(kindOf(order), verify, where));
  out.push(...multiRunProblems(order, where));
  return out;
}

// ORD-0052 part 4 (AMD-0037): an order is one run. A draft that plans its work over two or more runs, or keeps a spare
// run, is refused: the scope is two orders. The lock holds for drafts created on or after MULTI_RUN_SINCE; orders already
// placed, and their amendments, are history. `budget_max_attempts` is not a plan: it is the limit of new attempts.
export const MULTI_RUN_SINCE = '2026-11-26';
const MULTI_RUN_PATTERNS = [
  /\bthe plan per run\b/i,
  /\brun\s+[1-9]\s+(?:does|covers|takes|handles|builds|writes|ends with)\b/i,
  /\b(?:second|third|fourth|2nd|3rd|4th)\s+run\s+(?:does|covers|takes|handles|builds|writes|will)\b/i,
  /\bthe\s+next\s+run\s+(?:does|covers|takes|handles|will)\b/i,
  /^\s*\|\s*runs?\s*\|/im,
  /\b(?:spare|reserve)\s+(?:run|attempt)s?\b/i,
  /\b(?:second|third|fourth|\d(?:st|nd|rd|th))\s+(?:run|attempt)\s+is\s+(?:the\s+)?(?:spare|reserve)\b/i,
  /\bcorrida\s+[1-9]\s+(?:hace|cubre|toma|termina)\b/i,
  /\bcorrida\s+de\s+reserva\b/i,
];
export function multiRunProblems(orderText, where) {
  let created = '';
  try { created = parseFrontMatter(orderText).fields.get('created')?.value ?? ''; } catch { return []; }
  if (!created || created < MULTI_RUN_SINCE) return [];
  const text = String(orderText).replace(/\r\n/g, '\n');
  return MULTI_RUN_PATTERNS.some((re) => re.test(text)) ? [`E_ORDER_MULTI_RUN ${where}: una orden es una sola corrida; divide el alcance en dos órdenes separadas`] : [];
}

// ORD-0051 part 5 item 8 (OBS-231): an order of kind `migration` or `data_op` rehearses on a scratch copy of the data: the
// write and then the rollback, with the counts before, after the write and after the rollback, and the rollback equal to
// the start. Its verify file runs that rehearsal as a check: the words "rehearse", "write", "rollback" and "counts".
export function rehearsalProblems(kind, verify, where) {
  if (!['migration', 'data_op'].includes(kind)) return [];
  const checks = Array.isArray(verify?.checks) ? verify.checks : [];
  const ok = checks.some((c) => { const s = `${c?.name} ${c?.run}`.toLowerCase(); return /rehears/.test(s) && /\bwrite\b/.test(s) && /rollback/.test(s) && /count/.test(s); });
  return ok ? [] : [`E_ORDER_LINT ${where}: an order of kind ${kind} must rehearse on a scratch copy of the data: its verify file needs a check that runs the write and then the rollback and compares the counts before, after the write and after the rollback (the rollback equal to the start); name it "…rehearse write and rollback, counts…" and make its run say the same`];
}

// (c) every command of a code span or block of the order and its amendments, and the run of its checks, against the
// deny list of the permission profile (by the same function), with the allowed way. A line that negates ("never",
// "refused") describes a ban, not a command to run.
const NEGATING = /\b(?:never|not|no|refus\w*|denied|deny|forbid\w*|cannot|without)\b/i;
export function commandsOf(text) {
  const out = [];
  const t = String(text).replace(/\r\n/g, '\n');
  for (const m of t.matchAll(/```[^\n]*\n([\s\S]*?)```/g)) for (const l of m[1].split('\n')) if (l.trim()) out.push(l.trim());
  for (const line of t.replace(/```[\s\S]*?```/g, '').split('\n')) {
    if (NEGATING.test(line)) continue;
    for (const m of line.matchAll(/`([^`]+)`/g)) out.push(m[1].trim());
  }
  return out;
}

const commandsIn = (texts, verify) => [...texts.flatMap(commandsOf), ...[...(verify?.preflight ?? []), ...(verify?.checks ?? [])].map((c) => String(c?.run ?? ''))];

// ORD-0061 part 1: every command of the order, its amendments and its verify file that the profile in force denies or asks
// about: the plugin's own deny list and the rules of `.claude/settings.json` / `.claude/settings.local.json` of the project.
// [{ command, rule, kind: 'deny' | 'ask' }], each pair once.
export function profileHits(texts, verify, root) {
  const rules = root ? effectiveRules(root) : { deny: [], ask: [] };
  const out = [];
  const seen = new Set();
  for (const c of commandsIn(texts, verify)) {
    const hits = [...denyMet(c).map((rule) => ({ rule, kind: 'deny' })), ...profileMet(c, rules)];
    for (const h of hits) {
      if (seen.has(`${c}|${h.rule}`)) continue;
      seen.add(`${c}|${h.rule}`);
      out.push({ command: c, ...h });
    }
  }
  return out;
}

// ORD-0061 part 1 item 3: at `aos run start`, the same comparison on the order, its amendments and its verify file.
// [{ command, rule, kind, part }]: part is "Part N" of the order, "amendment AMD-NNNN", "verify file" or "order".
export function startProfileWarnings(root, id) {
  const read = (p) => { try { return readFileSync(p, 'utf8'); } catch { return null; } };
  const orderText = read(join(root, '.analucia', 'orders', `${id}.md`));
  let verify = null;
  try { verify = JSON.parse(read(join(root, '.analucia', 'verify', `${id}.json`))); } catch { /* no verify file: its commands are not compared */ }
  const amendments = [];
  const dir = join(root, '.analucia', 'amendments');
  const mine = new RegExp(`^amends:\\s*${id}\\s*$`, 'm');
  for (const f of existsSync(dir) ? readdirSync(dir).filter((x) => x.endsWith('.md')).sort() : []) {
    const t = read(join(dir, f));
    if (t && mine.test(t.replace(/\r\n/g, '\n'))) amendments.push({ name: `amendment ${f.replace(/\.md$/, '')}`, text: t });
  }
  const sources = [
    ...(orderText ? partSections(orderText).map((p) => ({ name: `Part ${p.n}`, texts: [p.text], verify: null })) : []),
    ...(orderText ? [{ name: 'order', texts: [orderText], verify: null }] : []), // what is left after the parts: a command already found in a part is not repeated
    ...amendments.map((a) => ({ name: a.name, texts: [a.text], verify: null })),
    { name: 'verify file', texts: [], verify },
  ];
  const out = [];
  const seen = new Set();
  for (const s of sources) {
    for (const h of profileHits(s.texts, s.verify, root)) {
      if (seen.has(`${h.command}|${h.rule}`)) continue;
      seen.add(`${h.command}|${h.rule}`);
      out.push({ ...h, part: s.name });
    }
  }
  return out;
}

export function deniedCommandProblems(texts, verify, where, { root = null } = {}) {
  const out = [];
  const seen = new Set();
  const rules = root ? effectiveRules(root) : null;
  const cmds = commandsIn(texts, verify);
  for (const c of cmds) {
    for (const h of rules ? profileMet(c, rules) : []) {
      if (seen.has(`${c}|${h.rule}`)) continue;
      seen.add(`${c}|${h.rule}`);
      const way = allowedWay(h.rule);
      out.push(`E_DENIED_COMMAND ${where}: the order requires "${c}", which the permission profile in force ${h.kind === 'ask' ? 'asks about' : 'denies'} (rule "${h.rule}")${way ? `; the allowed way: ${way}` : ''}`);
    }
    if (/^git push\b.*(?:--delete\b|\s:[\w./-]+\s*$)/.test(c)) {
      if (!seen.has(c)) { seen.add(c); out.push(`E_DENIED_COMMAND ${where}: "${c}" deletes a branch on origin: FIRMAR does it when the order is closed (OBS-250); do not ask an executor to`); }
      continue;
    }
    for (const rule of denyMet(c)) {
      if (seen.has(`${c}|${rule}`)) continue;
      seen.add(`${c}|${rule}`);
      const way = allowedWay(rule);
      out.push(`E_DENIED_COMMAND ${where}: the order requires "${c}", which the permission profile denies (rule "${rule}")${way ? `; the allowed way: ${way}` : ''}`);
    }
  }
  return out;
}

// (d) a preflight check that names a path, branch or file a part of the order moves, deletes, renames or creates.
const CHANGES = /\b(?:moves?|delet\w+|renam\w+|creat\w+|remov\w+|adds?|writes?|replac\w+|prun\w+|drops?)\b/i;
// ORD-0057 part 3 (OBS-251): a leading dot is part of a path (`.analucia/events_backup.jsonl`); any other leading sign is not.
const pathish = (s) => (/[\\/]/.test(s) || /\.\w{2,5}$/.test(s)) && !/^[^\w.]/.test(s);
export function preflightStateProblems(orderText, verify, where) {
  const out = [];
  const pre = verify?.preflight ?? [];
  if (!pre.length) return out;
  for (const p of partSections(orderText)) {
    const changed = new Set();
    for (const line of p.text.split('\n')) {
      if (!CHANGES.test(line)) continue;
      for (const m of line.matchAll(/`([^`\s]+)`/g)) if (pathish(m[1])) changed.add(m[1].replace(/\/$/, ''));
    }
    for (const c of pre) {
      const run = String(c?.run ?? '');
      if (/\|\|/.test(run)) continue; // accepts both states: before or after
      const tokens = run.split(/[\s"'=]+/).map((t) => t.replace(/\/$/, '')).filter(Boolean);
      const hit = [...changed].find((x) => tokens.includes(x));
      if (hit) out.push(`E_ORDER_LINT ${where}: the preflight check "${c?.name}" looks at ${hit}, which Part ${p.n} changes: a second run would be stopped by the first run's work; make the check accept both states (before || after) or move it to the checks`);
    }
  }
  return out;
}

// ORD-0051 part 1 item 6 (d), the proof of `aos drafts --try`: the paths the order text says a part removes and the ones it
// makes. { remove: [path], create: [path] }; a path that appears in both (a move) is made at its last mention.
const REMOVES = /\b(?:delet\w+|remov\w+|renam\w+|moves?|prun\w+|drops?)\b/i;
const MAKES = /\b(?:creat\w+|adds?|writes?|replac\w+|moves?|renam\w+)\b/i;
// ORD-0067 part 6 (OBS-266): only a relative path inside the project is changed on the scratch tree: never a URL, an
// absolute path, a drive letter or a path that climbs out with "..".
const insideProject = (s) => !s.includes('://') && !/^(?:[\\/]|[A-Za-z]:)/.test(s) && !s.split(/[\\/]/).includes('..');
export function plannedChanges(orderText) {
  const remove = new Set();
  const create = new Set();
  for (const p of partSections(orderText)) {
    for (const line of p.text.split('\n')) {
      const paths = [...line.matchAll(/`([^`\s]+)`/g)].map((m) => m[1]).filter(pathish).filter(insideProject).map((x) => x.replace(/\/$/, ''));
      if (!paths.length || !CHANGES.test(line)) continue;
      const moving = /\b(?:moves?|renam\w+)\b/i.test(line);
      paths.forEach((x, i) => {
        if (moving) { if (i === 0) remove.add(x); else create.add(x); } else if (REMOVES.test(line)) remove.add(x);
        else if (MAKES.test(line)) create.add(x);
      });
    }
  }
  for (const x of create) remove.delete(x);
  return { remove: [...remove], create: [...create] };
}

export const kindOf = (orderText) => { try { return parseFrontMatter(orderText).fields.get('kind')?.value; } catch { return undefined; } };
