// Review of documents by the owner (AMD-0007 §1, ORD-0023 part A).
// An executor registers a document (review.requested, with the LF-normalised sha256 of its bytes); the owner decides in
// "aos sign" (review.decision: approve, comment or reject, with a note). A decision belongs to the content it reviewed:
// when the file changes, the decision stops counting and the document is waiting again. A decision never closes an order.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { hashLF } from './lock.mjs';
import { appendEvent, readLog } from './log.mjs';
import { writeReviewPage } from './markdown.mjs';
import { refuseOwnerCommand, reviewCommandProblem } from './owner-steps.mjs';
import { RuleError, replay } from './state.mjs';

export const REVIEW_DECISIONS = ['approve', 'comment', 'reject'];
const NOTE_REQUIRED = new Set(['comment', 'reject']);

const toPosix = (p) => p.split(sep).join('/');

// A path inside the project, written relative and with forward slashes, the way it is stored in the log.
export function reviewPath(root, path) {
  const abs = isAbsolute(path) ? path : resolve(root, path);
  const rel = toPosix(relative(resolve(root), abs));
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw new RuleError('E_REVIEW_PATH', `${path} is outside the project; a document for review lives inside it`);
  return rel;
}

// ORD-0047 part 16 (OBS-214): a document for the owner may carry one fixed section "## Estado" (status only). The hash an
// approval binds to leaves that section out, so changing only the status keeps the approval; any change elsewhere voids it.
// The section runs from its heading to the next heading of level 1 or 2, or the end. A document with no such section is
// hashed as its bytes, as before, so no earlier approval changes.
export const STATUS_HEADING = '## Estado';
export function withoutStatus(text) {
  const lines = String(text).replace(/\r\n/g, '\n').split('\n');
  const start = lines.findIndex((l) => /^## Estado\s*$/.test(l));
  if (start === -1) return null;
  const end = lines.findIndex((l, i) => i > start && /^#{1,2} /.test(l));
  const before = lines.slice(0, start).join('\n').replace(/\s+$/, '');
  const after = end === -1 ? '' : lines.slice(end).join('\n').replace(/\s+$/, '');
  return `${before}${after ? `\n\n${after}` : ''}\n`;
}
export function reviewHash(bytes) {
  const stripped = withoutStatus(Buffer.from(bytes).toString('utf8'));
  return hashLF(stripped === null ? bytes : Buffer.from(stripped, 'utf8'));
}
export const fileHash = (root, rel) => (existsSync(join(root, rel)) && statSync(join(root, rel)).isFile() ? reviewHash(readFileSync(join(root, rel))) : null);

// ORD-0042 part 9 (OBS-153): a document for the owner ends with the fixed section "## Decisiones". Each decision is one
// question followed by its options, one per line ("- A) …", "- B) …"); a document with nothing to decide writes the
// single line "Ninguna". Returns null when the section is right, else one sentence that says what to add.
export const DECISIONS_HEADING = '## Decisiones';
export function decisionsProblem(text) {
  const lines = String(text).replace(/\r\n/g, '\n').split('\n');
  const start = lines.findIndex((l) => /^## Decisiones\s*$/.test(l));
  if (start === -1) return `the document has no section "${DECISIONS_HEADING}"; add at the end: ${DECISIONS_HEADING}, then each decision as one question followed by its options ("- A) …", "- B) …"), or the single line Ninguna`;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^#{1,2} /.test(l));
  const body = (end === -1 ? rest : rest.slice(0, end)).map((l) => l.trim()).filter(Boolean);
  if (!body.length) return `the section "${DECISIONS_HEADING}" is empty; write each decision as one question followed by its options, or the single line Ninguna`;
  if (body.length === 1 && /^ninguna\.?$/i.test(body[0])) return null;
  const isOption = (l) => /^[-*] [A-Za-z0-9]{1,2}\) \S/.test(l);
  const questions = [];
  let current = null;
  for (const l of body) {
    if (isOption(l)) {
      if (!current) return `the section "${DECISIONS_HEADING}" has an option before any question ("${l}"); write the question on its own line first`;
      current.options += 1;
      if (!questions.includes(current)) questions.push(current);
    } else {
      current = { text: l, options: 0 };
      if (/\?$/.test(l)) questions.push(current);
    }
  }
  if (!questions.length) return `the section "${DECISIONS_HEADING}" has no decision; write each one as a question followed by its options, or the single line Ninguna`;
  const few = questions.find((q) => q.options < 2);
  if (few) return `the decision "${few.text}" has ${few.options} option(s); a decision needs at least two, one per line: "- A) …", "- B) …"`;
  return null;
}
// Documents that are text and can carry the section; a picture or a rendered page is registered as before.
const TEXT_DOC_RE = /\.(md|markdown|txt)$/i;

// ORD-0069 part 3 (OBS-271): a document for the owner keeps defects, limits by design and what nobody checked apart.
// `key` is the catalog key of the name FIRMAR shows.
export const REVIEW_GROUPS = [
  { heading: '## Defectos', key: 'review.defects' },
  { heading: '## Límites por diseño', key: 'review.limits' },
  { heading: '## No verificado', key: 'review.unchecked' },
];
// For each group, in the fixed order: { heading, key, items } with one item per line of the section (an indented line
// continues the item above it), or items: null when the document has no such section.
export function reviewGroups(text) {
  const lines = String(text).replace(/\r\n/g, '\n').normalize('NFC').split('\n');
  return REVIEW_GROUPS.map(({ heading, key }) => {
    const start = lines.findIndex((l) => l.trimEnd() === heading);
    if (start === -1) return { heading, key, items: null };
    const items = [];
    for (const l of lines.slice(start + 1)) {
      if (/^#{1,2} /.test(l)) break;
      if (!l.trim()) continue;
      if (/^\s/.test(l) && !/^\s*[-*] /.test(l) && items.length) items[items.length - 1] += ` ${l.trim()}`;
      else items.push(l.trim().replace(/^[-*] /, ''));
    }
    return { heading, key, items };
  });
}

export function requestReview(root, path, { order, agent, now = new Date() } = {}) {
  if (!order) throw new RuleError('E_MISSING_FIELD', 'a review needs --order ORD-NNNN: the order the document belongs to');
  const rel = reviewPath(root, path);
  const sha256 = fileHash(root, rel);
  if (!sha256) throw new RuleError('E_FILE_MISSING', `${rel} does not exist or is not a file`);
  const { events } = readLog(root);
  if (!replay(events).records[order]) throw new RuleError('E_NO_ORDER', `${order} is not in the event log; a document is reviewed for an admitted order`);
  if (TEXT_DOC_RE.test(rel)) {
    const problem = decisionsProblem(readFileSync(join(root, rel), 'utf8'));
    if (problem) throw new RuleError('E_REVIEW_DECISIONS', `${rel}: ${problem}`);
    // ORD-0055 part 1 item 4 (OBS-256): what the document asks of the owner is a decision, never a command.
    refuseOwnerCommand(reviewCommandProblem(readFileSync(join(root, rel), 'utf8')), `the document ${rel} (its sections "## Para el dueño" and "## Decisiones")`);
  }
  appendEvent(root, { type: 'review.requested', actor: 'executor', subject: order, agent, payload: { path: rel, sha256, order } }, { now });
  // ORD-0069 part 3: missing groups are a warning of the caller, never a refusal.
  const missing = TEXT_DOC_RE.test(rel) ? reviewGroups(readFileSync(join(root, rel), 'utf8')).filter((g) => !g.items).map((g) => g.heading) : [];
  return { path: rel, sha256, order, missing };
}

// One entry per path, from the log only, plus the current hash of the file on disk.
//   status: waiting (no decision for this content since the last request) | approve | comment | reject | missing
//   correction: the latest event for the path is a comment or reject (the agent has a note to apply)
// ORD-0046 part 7 (OBS-195): the order that was working when the document was last requested.
function workingOrderAt(events, index) {
  const open = [];
  for (let i = 0; i < index; i++) {
    const e = events[i];
    if (e.type === 'run.started' && e.subject) open.push(e.subject);
    else if (e.type === 'run.finished') { const k = open.lastIndexOf(e.subject); if (k !== -1) open.splice(k, 1); }
  }
  return open.at(-1) ?? null;
}

const OPEN_ORDER = (o) => o && !['closed', 'rejected', 'superseded', 'cancelled'].includes(o.state);
// The open order whose order file names `path` (its scope), or null.
function claimantOf(root, orders, path) {
  for (const id of Object.keys(orders).sort()) {
    if (!OPEN_ORDER(orders[id])) continue;
    try {
      if (readFileSync(join(root, '.analucia', 'orders', `${id}.md`), 'utf8').includes(path)) return id;
    } catch { /* no order file: no claim */ }
  }
  return null;
}

// ORD-0051 part 5 item 4 (AMD-0036): the time (ms) of the last commit of the open order `id` that changed the content a review
// binds to on `path` (a change of the "## Estado" section only is not one), or null when its branch has no such commit. An
// approval given before that time does not count: the file was changed again after it, even if it came back to the same bytes.
function lastContentCommit(root, id, path) {
  if (!id) return null;
  const git = (args) => spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' });
  const branches = git(['for-each-ref', '--format=%(refname)', `refs/heads/${id.toLowerCase()}-*`]).stdout.split('\n').filter(Boolean);
  if (!branches.length) return null;
  const blob = (sha) => { const r = spawnSync('git', ['-C', root, 'show', `${sha}:${path}`], { encoding: 'buffer' }); return r.status === 0 ? reviewHash(r.stdout) : null; };
  const log = git(['log', '--format=%H %ct', '-n', '40', ...branches, '--', path]).stdout.split('\n').filter(Boolean);
  for (const line of log) {
    const [sha, ct] = line.split(' ');
    const parent = git(['rev-parse', '-q', '--verify', `${sha}^`]);
    if (parent.status !== 0 || blob(sha) !== blob(parent.stdout.trim())) return Number(ct) * 1000;
  }
  return null;
}

// ORD-0051 part 6 item 4: the commits of the open order `id` that changed the content a review binds to on `path`, after
// `sinceMs`: [{ sha, subject }], oldest first. It is what FIRMAR names when an approval no longer counts.
function contentCommitsSince(root, id, path, sinceMs) {
  if (!id) return [];
  const git = (args) => spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' });
  const branches = git(['for-each-ref', '--format=%(refname)', `refs/heads/${id.toLowerCase()}-*`]).stdout.split('\n').filter(Boolean);
  if (!branches.length) return [];
  const blob = (sha) => { const r = spawnSync('git', ['-C', root, 'show', `${sha}:${path}`], { encoding: 'buffer' }); return r.status === 0 ? reviewHash(r.stdout) : null; };
  const out = [];
  for (const line of git(['log', '--format=%H %ct %s', '-n', '40', ...branches, '--', path]).stdout.split('\n').filter(Boolean)) {
    const [sha, ct, ...subject] = line.split(' ');
    if (Number(ct) * 1000 <= sinceMs) continue;
    const parent = git(['rev-parse', '-q', '--verify', `${sha}^`]);
    if (parent.status !== 0 || blob(sha) !== blob(parent.stdout.trim())) out.push({ sha: sha.slice(0, 7), subject: subject.join(' ') });
  }
  return out.reverse();
}

export function reviewState(root, events = readLog(root).events) {
  const docs = new Map();
  const orders = replay(events).orders;
  for (const [i, e] of events.entries()) {
    if (e.type !== 'review.requested' && e.type !== 'review.decision') continue;
    const p = e.payload ?? {};
    const d = docs.get(p.path) ?? { path: p.path, order: p.order ?? e.subject, requested: null, decisions: [], last: null };
    if (e.type === 'review.requested') d.requested = { ts: e.ts, sha256: p.sha256, i };
    else d.decisions.push({ ts: e.ts, decision: p.decision, note: p.note ?? '', sha256: p.sha256, actor: e.actor, after: d.requested?.i ?? null });
    d.order = p.order ?? d.order;
    d.last = e.type;
    docs.set(p.path, d);
  }
  return [...docs.values()].sort((a, b) => (a.path < b.path ? -1 : 1)).map((d) => {
    const current = fileHash(root, d.path);
    // Only an owner decision about this exact content, made after the latest request, counts.
    // ORD-0051 part 5 item 4: and not one given before the last commit of the open order on this file.
    const claimed = orders[d.order]?.state === 'closed' ? claimantOf(root, orders, d.path) : null;
    const lastCommit = lastContentCommit(root, OPEN_ORDER(orders[d.order]) ? d.order : claimed, d.path);
    const counting = d.decisions.filter((x) => x.actor === 'owner' && x.sha256 === current && x.after === (d.requested?.i ?? null) && (lastCommit === null || Date.parse(x.ts) >= lastCommit)).at(-1) ?? null;
    const latest = d.decisions.at(-1) ?? null;
    const status = !current ? 'missing' : counting ? counting.decision : 'waiting';
    // An approval that a later commit voided: the owner decision on this content that the time rule discarded.
    const discarded = !counting && lastCommit !== null ? d.decisions.filter((x) => x.actor === 'owner' && x.decision === 'approve' && x.sha256 === current && x.after === (d.requested?.i ?? null)).at(-1) : null;
    const voidedBy = discarded ? contentCommitsSince(root, OPEN_ORDER(orders[d.order]) ? d.order : claimed, d.path, Date.parse(discarded.ts)) : [];
    const correction = d.last === 'review.decision' && latest && NOTE_REQUIRED.has(latest.decision) ? latest : null;
    // A document whose order is closed is not shown for that order when another order changed it: it is reviewed in
    // the order that was working when it was requested again (OBS-195).
    const worker = d.requested ? workingOrderAt(events, d.requested.i) : null;
    let shownIn = orders[d.order]?.state === 'closed' && worker && worker !== d.order ? worker : d.order;
    // ORD-0051 part 5 item 5 (OBS-246): a document of a closed order that an open order names in its scope belongs to
    // that order, and is not asked about while that order still has a run to do (queued, active or blocked).
    const claim = orders[d.order]?.state === 'closed' ? claimantOf(root, orders, d.path) : null;
    if (claim) shownIn = claim;
    const waitsFor = claim && ['queued', 'active', 'blocked'].includes(orders[claim].state) ? claim : null;
    return { path: d.path, order: d.order, shownIn, waitsFor, voidedBy, sha256: current, requested: d.requested && { ts: d.requested.ts, sha256: d.requested.sha256 }, decision: counting, status, correction };
  });
}

export const waitingReviews = (root, events) => reviewState(root, events).filter((d) => d.status === 'waiting');
// ORD-0071 part 2 (OBS-292): the documents FIRMAR asks about now — waiting, not held for an order that still has a run to
// do, and shown under an open order. FIRMAR, `aos next` and the dispatcher read this one function.
export function askableReviews(root, events = readLog(root).events) {
  const orders = replay(events).orders;
  return waitingReviews(root, events).filter((d) => !d.waitsFor && OPEN_ORDER(orders[d.shownIn ?? d.order]));
}
export const corrections = (root, events) => reviewState(root, events).filter((d) => d.correction);

// A plain-words line for the owner: the first heading is the title, the first sentence of text is the summary.
export function describe(root, rel) {
  const text = readFileSync(join(root, rel), 'utf8').replace(/\r\n/g, '\n');
  const lines = text.split('\n').map((l) => l.trim());
  const title = lines.find((l) => /^#\s/.test(l))?.replace(/^#+\s*/, '') ?? rel.split('/').at(-1);
  const body = lines.find((l) => l && !l.startsWith('#') && !l.startsWith('---') && !/^[-*|>`]/.test(l)) ?? '';
  const summary = body.length > 140 ? `${body.slice(0, 139)}…` : body;
  return { title, summary };
}

// OBS-199: a comment sends an order back to work, so it needs a real note: not empty, not only the word itself, at
// least 10 letters.
export const COMMENT_MIN_LETTERS = 10;
export function usefulComment(note) {
  const text = String(note ?? '').trim();
  if (/^(comment|comentar|comentario|comenta)[\s.!:]*$/i.test(text)) return false;
  return (text.match(/\p{L}/gu) ?? []).length >= COMMENT_MIN_LETTERS;
}

// ORD-0069 part 4 (OBS-286): the order a document is labelled and decided under: the one FIRMAR groups it in, never an
// earlier closed one.
export const labelOrder = (d) => d.shownIn ?? d.order;

// `sha256`, when given, is the content the owner was shown: a document that changed since is not decided.
export function decideReview(root, rel, { decision, note = '', now = new Date(), sha256 = null }) {
  if (!REVIEW_DECISIONS.includes(decision)) throw new RuleError('E_REVIEW_DECISION', `${JSON.stringify(decision)} is not one of: ${REVIEW_DECISIONS.join(', ')}`);
  if (NOTE_REQUIRED.has(decision) && !note.trim()) throw new RuleError('E_REVIEW_DECISION', `"${decision}" needs a note`);
  if (decision === 'comment' && !usefulComment(note)) throw new RuleError('E_REVIEW_DECISION', `a comment needs a note of at least ${COMMENT_MIN_LETTERS} letters that is not only the word "comment": nothing was recorded; write the note, or approve`);
  const doc = reviewState(root).find((d) => d.path === rel);
  if (!doc || doc.status !== 'waiting') throw new RuleError('E_REVIEW_DECISION', `${rel} is not waiting for a review`);
  if (sha256 && doc.sha256 !== sha256) throw new RuleError('E_REVIEW_DECISION', `${rel} changed after it was shown: nothing was recorded for it`);
  const order = labelOrder(doc);
  appendEvent(root, { type: 'review.decision', actor: 'owner', subject: order, payload: { path: rel, decision, note: note.trim(), sha256: doc.sha256, order } }, { now });
  return { path: rel, decision, order };
}

// The system viewer, so the owner never has to know a path (ORD-0023 A6).
export function openWithSystemViewer(abs) {
  const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', abs]] : process.platform === 'darwin' ? ['open', [abs]] : ['xdg-open', [abs]];
  try {
    spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    return true;
  } catch {
    return false;
  }
}

// The review part of "aos sign": for each waiting document, the owner types approve, comment, reject or open
// (an empty answer leaves it for later). Returns the decisions made.
// ORD-0043 part 6: with `order`, only the documents of that order, together under one heading (`aos sign` shows
// them right before the checks of the order); `announce: false` leaves the total line to the caller.
// ORD-0046 part 7: `docs` is an explicit list (the documents of closed orders, shown last under `heading`). The owner's
// words have Spanish forms (APROBAR, COMENTAR, RECHAZAR, ABRIR); a note may follow the word on the same line.
export const REVIEW_WORDS = { approve: 'approve', aprobar: 'approve', comment: 'comment', comentar: 'comment', reject: 'reject', rechazar: 'reject', open: 'open', abrir: 'open' };
export async function reviewDocuments(root, { t, ask, out, now = new Date(), open = openWithSystemViewer, order = null, announce = true, docs = null, heading = null }) {
  const waiting = docs ?? waitingReviews(root).filter((d) => !d.waitsFor && (!order || labelOrder(d) === order));
  if (!waiting.length) return [];
  if (announce) out(t('review.waiting', { n: waiting.length }));
  if (heading) out(heading);
  else if (order) out(t('review.group', { order, n: waiting.length }));
  const made = [];
  // What the owner reads about a document before he is asked: title, path, summary and the groups it has (part 3).
  const show = (d) => {
    const { title, summary } = describe(root, d.path);
    out('');
    out(t('review.doc', { title, order: labelOrder(d) }));
    out(t('review.path', { path: d.path }));
    if (summary) out(t('review.summary', { summary }));
    const groups = TEXT_DOC_RE.test(d.path) ? reviewGroups(readFileSync(join(root, d.path), 'utf8')).filter((g) => g.items) : [];
    for (const g of groups) {
      out(`  ${t(g.key)}:`);
      for (const item of g.items.length ? g.items : [t('review.empty_group')]) out(`    - ${item}`);
    }
    return title;
  };
  // Records one decision, bound to the content that was shown.
  const record = (d, decision, note = '') => {
    if (fileHash(root, d.path) !== d.sha256) { out(t('review.changed', { path: d.path })); return; }
    const r = decideReview(root, d.path, { decision, note, now, sha256: d.sha256 });
    out(t(`review.done.${decision}`));
    made.push(r);
  };
  // ORD-0069 part 4 (OBS-286): two or more documents of one order are shown first and approved with one answer.
  if (order && waiting.length > 1) {
    for (const d of waiting) show(d);
    const words = { all: t('review.word_all'), one: t('review.word_one') };
    for (;;) {
      const typed = (await ask(t('review.choose_all', { ...words, n: waiting.length, order }))).trim().toUpperCase();
      if (!typed) { out(t('review.skipped')); return made; }
      if (typed === words.one.toUpperCase()) break;
      if (typed === words.all.toUpperCase()) {
        for (const d of waiting) { out(t('review.path', { path: d.path })); record(d, 'approve'); }
        return made;
      }
      out(t('review.invalid_all', words));
    }
  }
  for (const d of waiting) {
    const title = show(d);
    for (;;) {
      const typed = (await ask(t('review.choose', { title, order: labelOrder(d) }))).trim();
      if (!typed) { out(t('review.skipped')); break; }
      const [first, ...restWords] = typed.split(/\s+/);
      const answer = REVIEW_WORDS[first.toLowerCase()] ?? first.toLowerCase();
      const inline = restWords.join(' ');
      if (answer === 'open') {
        // ORD-0024 part D: a readable page, written in a temporary folder (never in the repository).
        const page = writeReviewPage(readFileSync(join(root, d.path), 'utf8'), { name: d.path, title, meta: `${labelOrder(d)} · ${d.path}` });
        out(open(page) ? t('review.opened') : t('review.open_failed', { path: page }));
        continue;
      }
      if (!REVIEW_DECISIONS.includes(answer)) { out(t('review.invalid')); continue; }
      let note = '';
      if (answer === 'comment') note = inline || await ask(t('review.ask_note'));
      if (answer === 'reject') note = inline || await ask(t('review.ask_reason'));
      if (NOTE_REQUIRED.has(answer) && !note.trim()) { out(t('review.note_required')); continue; }
      if (answer === 'comment' && !usefulComment(note)) { out(t('review.comment_short', { min: COMMENT_MIN_LETTERS })); continue; }
      record(d, answer, note);
      break;
    }
  }
  return made;
}
