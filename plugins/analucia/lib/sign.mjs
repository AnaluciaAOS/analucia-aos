// One signing command for the owner (AMD-0005 §3): verify what is finished, show it, close what passed after the
// owner types CLOSE, record owner.signed, commit the sign-off and push it through the pre-push guard.
// The typed confirmation at a real terminal stays (E_OWNER_TTY): a file edited by an agent never closes an order.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { listDrafts, placeDraftsWatched } from './drafts.mjs';
import { readProject } from './cost.mjs';
import { halfPlaced, orderFilesOf, withdrawPlacement } from './half-placed.mjs';
import { lastSuiteMs, suiteOutcome } from './not-worse.mjs';
import { clickWaitingLine } from './owner-steps.mjs';
import { confirmAmendment, pendingAmendments } from './orders-from-decisions.mjs';
import { waitingRuns } from './run-wait.mjs';
import { correctionsOf } from './verify-fix.mjs';
import { deleteOrderBranch } from './branches.mjs';
import { applyStraight, mergesWithoutTrailer, ownCommits } from './linear-merge.mjs';
import { refuseCommits } from './guards.mjs';
import { installLaunchers } from './launchers.mjs';
import { commitsAfterVerification, listLine, orderTip } from './approval-commit.mjs';
import { GIVEBACK_MIN_NOTE, WAIVER_MIN_REASON, close, failedGroups, sendBackForRework, verify, waiveFormChecks } from './lifecycle.mjs';
import { failureTable, normName } from './order-linter.mjs';
import { orderText } from './smoke-check.mjs';
import { appendEvent, readLog } from './log.mjs';
import { askableReviews, reviewDocuments, waitingReviews } from './review.mjs';
// One line that says why git refused, never more (AMD-0005 §3): `whyRefused`.
import { placementPushLine, pushPlacement, whyRefused } from './placement-push.mjs';
import { currentBranch, defaultBranch, pullRequestLink, signedNotOnMain } from './main-path.mjs';
import { projectName } from './owner-status.mjs';
import { typedWord } from './owner-words.mjs';
import { CYCLE_CAP, cyclesOf } from './dispatch.mjs';
import { LOCALES, catalog } from './onboarding.mjs';
import { gitNetwork } from './git-timeout.mjs';
import { behindGithub, retryPushes } from './github-sync.mjs';
import { pluginNews } from './update.mjs';
import { RuleError, replay } from './state.mjs';
import { parseFrontMatter } from './validate.mjs';
import { cutLine } from './check-limit.mjs';

// The owner's typed words: the English word as before, and the Spanish one (any case) next to it (ORD-0046 part 7).
// ORD-0051 part 5 item 7: one function reads them all (lib/owner-words.mjs), in any case, in both languages.
const wordIs = (answer, english) => typedWord(answer, english.toLowerCase());

const git = (root, args) => spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' });
// The owner's own pushes (the step to main and the sign-off): the push guard's second lock lets them through (ORD-0043 part 16).
// ORD-0047 part 11: with a time limit and no prompt, so a push never waits for ever.
// ORD-0051 part 5 item 3 (OBS-247): always `git push -u origin <branch>`: it creates the tracking when it is missing, so
// "no upstream branch" can never leave a signature on this computer only.
// A push of `branch:main` (by reference) never sets the tracking of the order branch to main.
const ownerPush = (root) => gitNetwork(root, ['push', '-u', 'origin', currentBranch(root)], { env: { AOS_OWNER_PUSH: '1' } });
const ownerPushRef = (root, refspec) => gitNetwork(root, ['push', 'origin', refspec], { env: { AOS_OWNER_PUSH: '1' } });
const localeOf = (root) => {
  try {
    const l = JSON.parse(readFileSync(join(root, '.analucia', 'project.json'), 'utf8')).locale;
    return LOCALES.includes(l) ? l : 'en';
  } catch {
    return 'en';
  }
};
const titleOf = (root, id) => {
  const p = join(root, '.analucia', 'orders', `${id}.md`);
  return existsSync(p) ? parseFrontMatter(readFileSync(p, 'utf8')).fields.get('title')?.value ?? '' : '';
};

// [{ name, flag }] for every check of the draft's verify file whose command carries a flag that lets it pass on empty input.
function emptyOkFlags(root, d) {
  try {
    const file = JSON.parse(readFileSync(join(root, d.verify), 'utf8'));
    return [...(file.preflight ?? []), ...(file.checks ?? [])].flatMap((c) => [...String(c?.run ?? '').matchAll(/--(empty-ok|placeholder-ok)\b/g)].map((m) => ({ name: String(c.name), flag: `--${m[1]}` })));
  } catch { return []; }
}

// ORD-0040 part 2: the drafts waiting come first. Each one is shown with the result of validating it; the valid
// ones are placed only after the owner types PLACE at the terminal: copied to the protected paths, hashed into
// director.lock and admitted by the tool itself. Anything else typed leaves them as drafts.
async function placeWaitingDrafts(root, { t, ask, out, now, push }) {
  const drafts = listDrafts(root);
  if (!drafts.length) return { placed: [], refused: [] };
  out(t('sign.drafts_title', { n: drafts.length }));
  for (const d of drafts) {
    if (d.ok) {
      out(t('sign.draft_ok', { id: d.id, title: d.title }));
      if (d.would_get) out(t('drafts.would_get', { would: d.would_get })); // ORD-0047 part 9: not yet given
      // ORD-0050 part 2 item 5: a high-risk draft shows its risk and the first lines of its rollback plan before the typed word.
      if (d.risk === 'high' && d.rollback) {
        out(t('sign.draft_risk', { file: d.rollback }));
        for (const l of readFileSync(join(root, d.rollback), 'utf8').split(/\r?\n/).filter((x) => x.trim()).slice(0, 5)) out(`      ${l}`);
      }
      // ORD-0051 part 1 item 5: each check that may pass on empty input (--empty-ok, --placeholder-ok), before the typed word.
      for (const e of emptyOkFlags(root, d)) out(t('sign.draft_empty_ok', { id: d.id, flag: e.flag, name: e.name }));
      // ORD-0042 part 10: the business rules of the draft, with their examples, before the typed confirmation.
      if (d.rules?.length) {
        out(t('sign.draft_rules', { id: d.id, n: d.rules.length }));
        for (const rule of d.rules) out(t('sign.draft_rule', { rule }));
      }
    }
    else {
      out(t('sign.draft_bad', { id: d.id }));
      for (const reason of d.problems) out(t('sign.draft_reason', { reason }));
    }
  }
  const ready = drafts.filter((d) => d.ok).map((d) => d.id);
  const notReady = drafts.filter((d) => !d.ok).map(({ id, problems }) => ({ id, problems }));
  if (!ready.length) return { placed: [], refused: notReady };
  // ORD-0067 part 1 item 1: placing runs the whole suite (the test baseline): said before the typed word.
  if (readProject(root)?.tests) {
    const ms = lastSuiteMs(root);
    out(ms === null ? t('sign.suite_unknown') : t('sign.suite_took', { min: Math.max(1, Math.round(ms / 60000)) }));
  }
  const answer = await ask(t('sign.drafts_confirm', { ids: ready.join(', ') }));
  if (!wordIs(answer, 'PLACE')) {
    out(t('sign.drafts_skipped'));
    return { placed: [], refused: notReady };
  }
  // Item 2: one line before each order, and one when its baseline starts and when it ends.
  const onStep = (s) => out(t(`sign.step_${s.kind}`, { id: s.id, i: s.i, n: s.n }));
  const r = await placeDraftsWatched(root, { ids: ready, now, onStep });
  for (const x of r.refused) out(t('sign.drafts_refused', { id: x.id, why: x.problems.join('; ') }));
  if (r.placed.length) {
    out(t('sign.drafts_placed', { ids: r.placed.join(', ') }));
    // Director paths and the log only (SPEC-0004 §4): the placement needs no order trailer.
    if (git(root, ['rev-parse', '--is-inside-work-tree']).stdout.trim() === 'true') {
      // Only these paths are committed, whatever else is staged in the project.
      const paths = ['.analucia/events.jsonl', '.analucia/director.lock', ...r.placed.flatMap((id) => [`.analucia/orders/${id}.md`, `.analucia/verify/${id}.json`, ...(existsSync(join(root, '.analucia', 'rollback', `${id}.md`)) ? [`.analucia/rollback/${id}.md`] : [])])];
      git(root, ['add', '--', ...paths]);
      const c = spawnSync('git', ['-C', root, 'commit', '-q', '-F', '-', '--', ...paths], { input: `Director: ${r.placed.join(', ')} placed (owner confirmed, aos sign)\n`, encoding: 'utf8' });
      if (c.status === 0) out(t('sign.drafts_committed', { commit: git(root, ['rev-parse', '--short', 'HEAD']).stdout.trim() }));
      // ORD-0071 part 1 (OBS-289): the placement commit reaches GitHub; the owner pushes their own open branch.
      const sent = push ? pushPlacement(root, r.placed, { owner: true, commit: c }) : null;
      if (sent) out(placementPushLine(t, sent));
    }
  }
  if (r.interrupted) out(t('sign.placing_stopped', { ids: r.placed.length ? r.placed.join(', ') : '-' }));
  return { placed: r.placed, refused: [...notReady, ...r.refused], interrupted: r.interrupted };
}

// ORD-0067 part 1 item 5: a placement whose process was killed left order files or lock lines with no record. Each one
// is named and, only after the typed word CONFIRM, withdrawn (moved, never deleted) with the function of
// `aos placement withdraw`; the lock and the log are committed.
async function withdrawHalfPlaced(root, { t, ask, out, now }) {
  const ids = halfPlaced(root);
  if (!ids.length) return [];
  for (const id of ids) out(t('sign.half_found', { id }));
  const answer = await ask(t('sign.half_confirm', { ids: ids.join(', ') }));
  if (!wordIs(answer, 'CONFIRM')) {
    out(t('sign.half_skipped'));
    return [];
  }
  for (const id of ids) withdrawPlacement(root, id, { reason: 'half placed: withdrawn after the owner typed CONFIRM in aos sign', actor: 'owner', now });
  out(t('sign.half_withdrawn', { ids: ids.join(', ') }));
  if (git(root, ['rev-parse', '--is-inside-work-tree']).stdout.trim() === 'true') {
    const tracked = git(root, ['ls-files', '--', ...ids.flatMap(orderFilesOf)]).stdout.split('\n').filter(Boolean);
    const paths = ['.analucia/events.jsonl', '.analucia/director.lock', ...tracked];
    git(root, ['add', '-A', '--', ...paths]);
    spawnSync('git', ['-C', root, 'commit', '-q', '-F', '-', '--', ...paths], { input: `Director: ${ids.join(', ')} withdrawn, half placed (owner confirmed, aos sign)\n`, encoding: 'utf8' });
  }
  return ids;
}

// ORD-0050 part 2 item 2 (OBS-182): an amendment that deviates from the owner's words is placed only after he types
// CONFIRM here. Placed: the file in .analucia/amendments/, its hash in director.lock, `record.amended` in the log.
async function placePendingAmendments(root, { t, ask, out, now }) {
  const pending = pendingAmendments(root);
  if (!pending.length) return [];
  for (const a of pending) out(t('sign.amend_deviation', { id: a.id, order: a.order ?? '?', deviation: a.deviation ?? '?' }));
  const answer = await ask(t('sign.amend_confirm', { ids: pending.map((a) => a.id).join(', ') }));
  if (!wordIs(answer, 'CONFIRM')) {
    out(t('sign.amend_skipped'));
    return [];
  }
  const placed = pending.map((a) => ({ id: a.id, rel: confirmAmendment(root, a, { now }) }));
  out(t('sign.amend_placed', { ids: placed.map((a) => a.id).join(', ') }));
  if (git(root, ['rev-parse', '--is-inside-work-tree']).stdout.trim() === 'true') {
    const paths = ['.analucia/events.jsonl', '.analucia/director.lock', ...placed.map((a) => a.rel)];
    git(root, ['add', '--', ...paths]);
    spawnSync('git', ['-C', root, 'commit', '-q', '-F', '-', '--', ...paths], { input: `Director: ${placed.map((a) => a.id).join(', ')} placed (owner confirmed, aos sign)\n`, encoding: 'utf8' });
  }
  return placed.map((a) => a.id);
}

export async function sign(root, { isTTY, ask, out = () => {}, now = new Date(), push = true, open } = {}) {
  if (!isTTY) throw new RuleError('E_OWNER_TTY', 'signing needs the owner at an interactive terminal; stdin is not a TTY (agents cannot sign). The owner double-clicks FIRMAR or runs "aos sign" in their own terminal');
  const t = catalog(localeOf(root));
  // ORD-0055 part 1 item 2 (OBS-237): FIRMAR opens with the runs that wait for his click (the same line as ESTADO).
  try { const waits = clickWaitingLine(readLog(root).events, t, now); if (waits) out(waits); } catch { /* a line of help */ }
  out(t('sign.project', { project: projectName(root) })); // ORD-0046 part 7: where the owner is
  // ORD-0050 part 7 item 5 (OBS-242): the runs that wait for his one step, with the order's ID.
  try { for (const r of waitingRuns(readLog(root).events)) out(t('ostatus.run_waits', { id: r.id, step: r.for })); } catch { /* a line of help */ }
  // ORD-0067 part 1 item 5: what a cut placement left comes first, before any review, check or draft.
  await withdrawHalfPlaced(root, { t, ask, out, now });
  // ORD-0051 part 5 item 1 (OBS-257): FIRMAR starts by retrying the push of what GitHub lacks, and offers no PLACE and no
  // CLOSE while it still lacks something.
  if (push) {
    const held = retryPushes(root, { push: pushOf(root) }).behind;
    // A GitHub that cannot be read at the start does not stop the signature (offline work is kept); the end says ERROR.
    if (held?.length) {
      out(githubLine(t, held));
      out(t('sign.github_holds'));
      return { signed: [], failed: [], reviewed: [], placed: [], not_placed: [], pushed: false, behind: held ?? [] , unreadable: held === null };
    }
  }
  await placePendingAmendments(root, { t, ask, out, now });
  const drafts = await placeWaitingDrafts(root, { t, ask, out, now, push });
  // ORD-0067 part 1: the owner interrupted the placement: the window ends here.
  if (drafts.interrupted) return { signed: [], failed: [], reviewed: [], placed: drafts.placed, not_placed: drafts.refused, pushed: false, interrupted: true };
  const result = await signOrders(root, { t, ask, out, now, push, open });
  // ORD-0041 part 7 (AMD-0015 §7): at least one order closed on a branch that is not the default branch, and the
  // sign-off pushed: offer the step to the default branch.
  // ORD-0055: the word UNIR typed at the closing question already answered this one; the question is shown, not asked.
  const askStep = result.mergeToo ? async (question) => { out(`${String(question).trim()} ${result.mergeToo}`); return result.mergeToo; } : ask;
  // ORD-0056 part 3 item 1 (OBS-229): nothing signed now, but a signed order of this branch is not on the default branch yet
  // (an empty Enter earlier): the same step is offered again.
  const waiting = push && !result.signed?.length && !result.failed?.length ? signedNotOnMain(root) : [];
  const merged = result.signed?.length && result.pushed ? await offerStepToDefault(root, { t, ask: askStep, out, ids: result.signed }) : waiting.length ? await offerStepToDefault(root, { t, ask, out, ids: waiting }) : undefined;
  // ORD-0050 part 6 item 3 (OBS-234): the merge is on the default branch and pushed: the branch of each closed order goes.
  if (merged?.done) for (const id of result.signed ?? []) deleteOrderBranch(root, id, { out, into: merged.into });
  // OBS-254: a CLOSE that brought a higher plugin version to the default branch says, in one line, what this computer does about it.
  if (merged?.done) {
    try { const news = pluginNews(root, merged.into); if (news) out(t(news.key, { have: news.have, new: news.new })); } catch { /* a line of help */ }
  }
  // After every push it made, FIRMAR compares GitHub with this computer: never OK while GitHub is behind.
  let behind = [];
  if (push) {
    behind = behindGithub(root);
    // A refused push to the default branch leaves this computer's copy unmoved: GitHub still lacks the signed work.
    if (merged?.pushFailed && behind && !behind.some((b) => b.branch === merged.into)) behind.push({ branch: merged.into });
    if (behind === null || behind.length) out(githubLine(t, behind));
  }
  return { ...result, placed: drafts.placed, not_placed: drafts.refused, ...(merged ? { merged } : {}), ...(push && (behind === null || behind.length) ? { behind: behind ?? [], unreadable: behind === null } : {}) };
}

// The one ERROR line: what is not on GitHub and the one step. `behind` null: GitHub could not be read.
const pushOf = (root) => (b) => (b === currentBranch(root) ? ownerPush(root) : ownerPushRef(root, `${b}:${b}`));
const githubLine = (t, behind) => (behind === null ? t('sign.github_unreadable') : t('sign.github_behind', { what: behind.map((b) => b.branch).join(', ') }));

// ORD-0043 part 2: the waiver, offered only here (the caller already checked that this is the owner's terminal) and
// only when every failed check of the order is of class form. Each one is shown with its name, its command and its
// exit code, and needs the typed word WAIVE and a written reason of at least ten characters. One check not waived:
// nothing is waived (null).
async function offerWaiver(root, id, { t, ask, out, results, names }) {
  let commands = new Map();
  try {
    commands = new Map(JSON.parse(readFileSync(join(root, '.analucia', 'verify', `${id}.json`), 'utf8')).checks.map((c) => [c.name, c.run]));
  } catch { /* the verify file was read by aos verify a moment ago; without it the command is not shown */ }
  out(t('sign.waive_title', { id, n: names.length }));
  const list = [];
  for (const name of names) {
    const r = results.find((c) => c.name === name && !c.passed);
    out(t('sign.waive_check', { name, run: commands.get(name) ?? '?', exit: r.exit, expected: r.expect_exit }));
    if ((await ask(t('sign.waive_word', { name }))).trim() !== 'WAIVE') return null;
    const reason = (await ask(t('sign.waive_reason', { min: WAIVER_MIN_REASON }))).trim();
    if (reason.length < WAIVER_MIN_REASON) {
      out(t('sign.waive_short', { min: WAIVER_MIN_REASON }));
      return null;
    }
    list.push({ check: name, reason });
  }
  return list;
}

async function signOrders(root, { t, ask, out, now, push, open }) {
  // AMD-0007 §1: documents waiting for the owner's review come first; a decision is not a close.
  // ORD-0043 part 6: one gate per order. The reviews of one order are shown together, right before its checks; the
  // documents of an order that is not delivered yet come first, one order at a time.
  const orders = replay(readLog(root).events).orders;
  // ORD-0051 part 5 item 5 (OBS-240, OBS-246): FIRMAR asks only about open orders. A document of a closed order that an
  // open order changes waits for that order (one line, no question); one that nothing open claims is not shown again.
  const allWaiting = waitingReviews(root);
  for (const d of allWaiting.filter((x) => x.waitsFor)) out(t('review.waits_for', { path: d.path, id: d.waitsFor }));
  const waitingDocs = askableReviews(root); // ORD-0071 part 2: the one function `next` and `dispatch` use too
  if (waitingDocs.length) out(t('review.waiting', { n: waitingDocs.length }));
  // ORD-0051 part 6 item 4: an approval that a later commit voided says which commits came after it.
  for (const d of waitingDocs.filter((x) => x.voidedBy?.length)) out(t('review.voided', { path: d.path, n: d.voidedBy.length, list: listLine(d.voidedBy) }));
  const reviewed = [];
  const reviewOf = async (id) => {
    const made = await reviewDocuments(root, { t, ask, out, now, order: id, announce: false, ...(open ? { open } : {}) });
    reviewed.push(...made);
    return made;
  };
  // ORD-0046 part 7 (OBS-195): the orders he came for come first (drafts, then the delivered and verified orders, each
  // with its own documents right before its checks). Documents of other open orders follow; the documents of orders
  // already closed come last, under a heading that says so. A document changed by another order belongs to that order.
  const docOrder = (d) => d.shownIn ?? d.order;
  const restOfDocuments = async () => {
    const left = (docs) => docs.filter((d) => !reviewed.some((r) => r.path === d.path));
    for (const id of [...new Set(left(askableReviews(root)).map(docOrder))].filter((o) => !['delivered', 'verified'].includes(orders[o]?.state)).sort()) await reviewOf(id);
    // The documents of orders already closed are never shown again (OBS-240).
  };
  const reworked = [];
  // ORD-0043 part 4: a blocked order is not offered for signature; one line says what it waits for.
  for (const id of Object.keys(orders).filter((o) => orders[o].state === 'blocked').sort()) {
    out(t('sign.blocked', { id, by: orders[id].reason ?? orders[id].blocked_by ?? '-' })); // ORD-0055: no command in the owner's window; `aos next` gives it to the executor
  }
  // ORD-0051 part 6 item 4 (OBS-214): an approval covers one commit. A verified order whose branch got commits after the one its
  // verification recorded is checked again now (FIRMAR says which commits came after); the others keep their approval.
  const verifiedIds = Object.keys(orders).filter((id) => orders[id].state === 'verified').sort();
  const after = new Map(verifiedIds.map((id) => [id, commitsAfterVerification(root, id, orders[id].evidence.filter((e) => e.level === 'verified').at(-1))]).filter(([, c]) => c.length));
  const delivered = [...Object.keys(orders).filter((id) => orders[id].state === 'delivered'), ...after.keys()].sort();
  const alreadyVerified = verifiedIds.filter((id) => !after.has(id));
  if (!delivered.length && !alreadyVerified.length) {
    out(t('sign.none'));
    await restOfDocuments();
    return reviewed.length ? commitSignOff(root, { t, out, push, closed: [], failed: [], reviewed }) : { signed: [], failed: [], reviewed };
  }
  const passed = [];
  const failed = [];
  const waivers = new Map(); // ORD-0043 part 2: order → the checks of form the owner waived, written only after CLOSE
  for (const id of delivered) {
    // ORD-0043 part 6: one decision of corrections (comment or reject) sends this order back for rework, with the
    // transition delivered -> active that exists; its checks are not run and the other orders are not touched.
    const corrections = (await reviewOf(id)).filter((d) => d.decision !== 'approve');
    if (corrections.length) {
      try {
        sendBackForRework(root, id, { documents: corrections.length, isTTY: true, now });
        out(t('sign.rework', { id, n: corrections.length }));
        reworked.push(id);
      } catch (x) {
        if (!x.code) throw x;
        out(t('sign.rework_held', { id, n: corrections.length, why: x.code }));
      }
      continue;
    }
    if (after.has(id)) out(t('sign.commits_after', { id, n: after.get(id).length, list: listLine(after.get(id)) }));
    out(t('sign.checking', { id, title: titleOf(root, id) }));
    // ORD-0082 part 5: a check the director corrected is said before it is run, with the owner's words.
    for (const c of correctionsOf(readLog(root).events, id)) out(t('sign.check_corrected', { date: c.date, words: c.decision }));
    // ORD-0077 (OBS-379): how long the last suite took, that a recorded result is reused, and not to click in the window.
    if (readProject(root)?.tests) {
      const ms = lastSuiteMs(root);
      out(ms === null ? t('sign.verify_suite_unknown') : t('sign.verify_suite', { min: Math.max(1, Math.round(ms / 60000)) }));
    }
    const rows = failureTable(orderText(root, id) ?? '') ?? [];
    const onCheck = (c) => {
      out(c.passed ? t(c.passed_on_second_run ? 'sign.check_pass_second' : 'sign.check_pass', { name: c.name }) : t('sign.check_fail', { name: c.name, exit: c.exit, expected: c.expect_exit }));
      if (c.cut) out(`  ${cutLine(c.limit_ms)}`); // ORD-0053 part 2
      // ORD-0051 part 1 item 3: the row of the order's table says who fixes a failed check, next to it.
      const row = c.passed ? null : rows.find((r) => normName(r.check) === normName(c.name));
      if (row) out(t('sign.who_fixes', { who: row.who, action: row.action }));
    };
    // ORD-0081 part 6: when the verification ends, one line says whether the suite was reused or ran now.
    const began = new Date().toISOString();
    const suiteLine = () => {
      try {
        if (!readProject(root)?.tests) return;
        const o = suiteOutcome(root, id, began);
        if (o) out(o.reused ? t('sign.suite_reused', { run: o.reused }) : t('sign.suite_ran', { min: o.ranMin }));
      } catch { /* a help */ }
    };
    try {
      const r = verify(root, id, { onCheck, onSwitch: ({ from, to }) => out(t('branch.switched', { id, from, to })) });
      suiteLine();
      out(t('sign.evidence', { path: r.evidence }));
      out(t('sign.ready', { id }));
      // ORD-0051 part 1 item 7: how many tests changed their expected result, before the typed CLOSE.
      if (r.changedTests > 0) out(t('sign.changed_tests', { n: r.changedTests }));
      passed.push(id);
    } catch (x) {
      if (!x.code) throw x;
      suiteLine();
      if (x.evidence) out(t('sign.evidence', { path: x.evidence }));
      if (x.code === 'E_VERIFY_BRANCH') out(t('sign.branch_blocked', { id, expected: x.expected, current: x.current })); // ORD-0064
      // ORD-0043 part 2: every failed check is of class form → the owner may waive each one with a written reason.
      const groups = x.code === 'E_VERIFY_FAILED' ? failedGroups(x.results ?? []) : null;
      if (groups && groups.form.length && !groups.substance.length) {
        const waived = await offerWaiver(root, id, { t, ask, out, results: x.results, names: groups.form });
        if (waived) {
          waivers.set(id, waived);
          out(t('sign.waived', { id, n: waived.length }));
          passed.push(id);
          continue;
        }
        out(t('sign.waive_none', { id }));
      }
      const why = !groups ? x.code : groups.form.length ? `substance: ${groups.substance.join(', ') || '-'}; form: ${groups.form.join(', ')}` : groups.substance.join(', ');
      out(t('sign.failed', { id, why }));
      failed.push(id);
    }
  }
  for (const id of alreadyVerified) {
    await reviewOf(id);
    out(t('sign.checking', { id, title: titleOf(root, id) }));
    const ev = orders[id].evidence.filter((e) => e.level === 'verified').at(-1);
    if (ev?.path) out(t('sign.evidence', { path: ev.path }));
    out(t('sign.already', { id }));
    passed.push(id);
  }
  await restOfDocuments();
  if (!passed.length) {
    if (failed.length || !reworked.length) out(t('sign.nothing_passed'));
    // ORD-0051 part 5 item 2: a failed order can be given back at once (Enter leaves it).
    const back = failed.length ? await giveBack(root, failed, { t, ask, out, now, optional: true }) : [];
    return reviewed.length || back.length ? commitSignOff(root, { t, out, push, closed: [], failed, reviewed }) : { signed: [], failed, reviewed };
  }
  out(t('sign.giveback_hint', { ids: passed.join(', '), min: GIVEBACK_MIN_NOTE }));
  // ORD-0055 part 1 item 5 (one channel, one word per decision): when the signature is made on a branch that is not
  // the default one, the word UNIR (MERGE) typed here closes and then takes the step to the default branch, with every
  // check of that step as before; CERRAR (CLOSE) alone closes and leaves that step for its own question, as before.
  const step = push ? stepTarget(root) : null;
  const answer = await ask(step ? t('sign.confirm_merge', { ids: passed.join(', '), into: step.into }) : t('sign.confirm', { ids: passed.join(', ') }));
  if (typedWord(answer, 'giveback')) {
    await giveBack(root, passed, { t, ask, out, now });
    return commitSignOff(root, { t, out, push, closed: [], failed, reviewed });
  }
  const mergeToo = step && wordIs(answer, 'MERGE') ? String(answer).trim() : null; // the word as he typed it
  if (!wordIs(answer, 'CLOSE') && !mergeToo) {
    // The review decisions already made are kept and committed; no order is closed.
    if (reviewed.length) commitSignOff(root, { t, out, push, closed: [], failed, reviewed });
    throw new RuleError('E_NOT_CONFIRMED', t('sign.not_confirmed'));
  }
  // The owner typed CLOSE at a terminal: the same owner-only close as "aos close", without asking twice.
  // ORD-0043 part 2: the waivers are written now, after the owner's CLOSE: into the verify evidence (WAIVED) and
  // then into the payload of the sign-off event; the order goes on as one whose checks all passed.
  const waived = [];
  for (const [id, list] of waivers) waived.push(...waiveFormChecks(root, id, { waivers: list, isTTY: true, now }));
  await close(root, passed, { isTTY: true, ask: async () => 'CLOSE', now });
  // ORD-0051 part 6 item 4: the signature names the commit it covers, per order.
  const commits = Object.fromEntries(passed.map((id) => [id, orderTip(root, id)]).filter(([, c]) => c));
  appendEvent(root, { type: 'owner.signed', actor: 'owner', subject: null, payload: { orders: passed, failed, ...(waived.length ? { waived } : {}), ...(Object.keys(commits).length ? { commits } : {}) } }, { now });
  out(t('sign.closed', { ids: passed.join(', ') }));
  return { ...commitSignOff(root, { t, out, push, closed: passed, failed, reviewed }), ...(mergeToo ? { mergeToo } : {}) };
}

// { branch, into } when a signature made now is on a branch that is not the default one (the step FIRMAR offers), else null.
function stepTarget(root) {
  const branch = currentBranch(root);
  const into = defaultBranch(root);
  return into && branch && branch !== 'HEAD' && branch !== into ? { branch, into } : null;
}

// ORD-0051 part 5 item 2: "Devolver al ejecutor" for a delivered or verified order, with a note of at least 10 letters.
async function giveBack(root, ids, { t, ask, out, now, optional = false }) {
  const done = [];
  const orders = replay(readLog(root).events).orders;
  for (const id of ids) {
    // ORD-0051 part 6 item 1: no further give-back after CYCLE_CAP cycles without converging.
    if (cyclesOf(orders[id]) >= CYCLE_CAP) { out(t('sign.giveback_cap', { id, n: cyclesOf(orders[id]) })); continue; }
    const note = String(await ask(t('sign.giveback_note', { id, min: GIVEBACK_MIN_NOTE }))).trim();
    if (optional && !note) continue;
    if (note.length < GIVEBACK_MIN_NOTE) { out(t('sign.giveback_short', { id, min: GIVEBACK_MIN_NOTE })); continue; }
    try {
      sendBackForRework(root, id, { isTTY: true, now, note });
      out(t('sign.giveback_done', { id }));
      done.push(id);
    } catch (x) {
      if (!x.code) throw x;
      out(`${id}: ${x.message}`);
    }
  }
  return done;
}

// The link and its one line come BEFORE any other advice, each time the signed order cannot reach the default branch by itself.
const linkFirst = (root, { t, out, branch, into }) => {
  const url = pullRequestLink(root, { branch, into });
  if (!url) return;
  out(t('sign.pr_link', { url }));
  out(t('sign.pr_link_hint'));
};

// ORD-0041 part 7 (AMD-0015 §7): the step to the default branch, after a signature on another branch. It shows the
// branch, the number of commits and that it is a fast-forward, and asks for the typed word MERGE. On that word:
// switch, merge --ff-only, push (through the pre-push guard). If a fast-forward is not possible, or a step fails,
// nothing further changes and one line says so. Never a force, never a merge commit. The caller already checked
// that this is the owner's terminal. Returns undefined when there is nothing to offer (already on the default branch).
async function offerStepToDefault(root, { t, ask, out, ids = [] }) {
  const branch = git(root, ['rev-parse', '--abbrev-ref', 'HEAD']).stdout.trim();
  const into = defaultBranch(root);
  if (!into || !branch || branch === 'HEAD' || branch === into) return undefined;
  gitNetwork(root, ['fetch', '-q', 'origin', into]); // what the remote has now; without a network the local knowledge is used
  const commits = Number(git(root, ['rev-list', '--count', `refs/heads/${into}..HEAD`]).stdout.trim() || 0);
  const result = { offered: false, done: false, branch, into, commits };
  const contains = (ref) => git(root, ['rev-parse', '--verify', '-q', ref]).status !== 0 || git(root, ['merge-base', '--is-ancestor', ref, 'HEAD']).status === 0;
  if (!contains(`refs/heads/${into}`) || !contains(`refs/remotes/origin/${into}`)) {
    // ORD-0051 part 5 item 3: a second order signed back to back, its branch behind main: brought up to date by itself
    // when the files of the two orders do not overlap; otherwise it is left as it is and the director decides.
    const up = bringUpToDate(root, branch, into, ids);
    if (up.status === 'log') {
      linkFirst(root, { t, out, branch, into });
      out(t('sign.merge_log_overlap', { branch, into, orders: up.orders.length ? up.orders.join(', ') : ids.join(', ') }));
      return result;
    }
    if (up.status !== 'merged') {
      linkFirst(root, { t, out, branch, into });
      out(t('sign.merge_not_ff', { branch, into }));
      return result;
    }
  }
  // ORD-0054 part 1 (OBS-261): a merge commit without the trailer of the signed order never goes to the default branch.
  // Such a branch does not go by reference: its own commits are applied one by one (stepStraight).
  const straight = mergesWithoutTrailer(root, { into, ids }).length > 0;
  result.offered = true;
  const answer = await ask(straight ? t('sign.merge_offer_straight', { branch, into, n: ownCommits(root, { into }).length }) : t('sign.merge_offer', { branch, into, n: commits }));
  if (!wordIs(answer, 'MERGE')) {
    out(t('sign.merge_skipped', { into, branch }));
    return { ...result, skipped: true };
  }
  if (straight) return stepStraight(root, { t, out, result });
  // By reference (OBS-239): the order branch is pushed to the default branch through the guard, then a fetch, then the
  // local default branch moves to the same commit without touching the files of the folder.
  const head = git(root, ['rev-parse', 'HEAD']).stdout.trim();
  const p = ownerPushRef(root, `${branch}:${into}`);
  if (p.status !== 0) {
    linkFirst(root, { t, out, branch, into });
    out(t('sign.merge_unpushed', { into, why: whyRefused(p) }));
    return { ...result, pushFailed: true };
  }
  gitNetwork(root, ['fetch', '-q', 'origin', into]);
  const mv = git(root, ['branch', '-f', into, head]);
  if (mv.status !== 0) {
    out(t('sign.merge_failed', { into, step: `git branch -f ${into}`, why: whyRefused(mv) }));
    return { ...result, done: true, local: false };
  }
  out(t('sign.merge_done', { into, commit: git(root, ['rev-parse', '--short', head]).stdout.trim() }));
  return { ...result, done: true };
}

// ORD-0054 part 1: the order's own commits, applied one by one on what GitHub has of the default branch (in a temporary
// worktree, lib/linear-merge.mjs), checked with the guard's own function, pushed through the guard, fetched, and the
// local default branch moved there by reference. A commit that conflicts: nothing is pushed and one line says which.
function stepStraight(root, { t, out, result }) {
  const { branch, into } = result;
  const a = applyStraight(root, { into });
  if (a.status === 'conflict') { linkFirst(root, { t, out, branch, into }); out(t('sign.merge_conflict', { into, commit: a.commit, subject: a.subject })); return result; }
  if (a.status === 'differs') { linkFirst(root, { t, out, branch, into }); out(t('sign.merge_tree_differs', { into, branch })); return result; }
  if (a.status !== 'applied') { out(t('sign.merge_failed', { into, step: a.step, why: a.why })); return result; }
  // The hook judges what the folder's branch carries; these commits are not on it, so the same function judges them here.
  try {
    refuseCommits(root, a.commits, { range: `${into}..${a.tip.slice(0, 7)}` });
  } catch (x) {
    if (!x.code) throw x;
    linkFirst(root, { t, out, branch, into });
    out(t('sign.merge_unpushed', { into, why: `${x.code} ${x.problems?.[0] ?? x.message}` }));
    return { ...result, pushFailed: true };
  }
  const p = ownerPushRef(root, `${a.tip}:refs/heads/${into}`);
  if (p.status !== 0) {
    linkFirst(root, { t, out, branch, into });
    out(t('sign.merge_unpushed', { into, why: whyRefused(p) }));
    return { ...result, pushFailed: true };
  }
  gitNetwork(root, ['fetch', '-q', 'origin', into]);
  const mv = git(root, ['branch', '-f', into, a.tip]);
  if (mv.status !== 0) {
    out(t('sign.merge_failed', { into, step: `git branch -f ${into}`, why: whyRefused(mv) }));
    return { ...result, done: true, local: false, straight: a.commits.length };
  }
  out(t('sign.merge_done', { into, commit: git(root, ['rev-parse', '--short', a.tip]).stdout.trim() }));
  return { ...result, done: true, straight: a.commits.length };
}

// The files each side changed since the two branches parted, the log and the lock aside (they are appended by every order).
const changedSince = (root, base, ref) => new Set(git(root, ['diff', '--name-only', `${base}..${ref}`]).stdout.split('\n').filter(Boolean));
// The files every order appends to: the log (one chain), its lock and the evidence folders.
const SHARED = (f) => f === '.analucia/events.jsonl' || f === '.analucia/director.lock' || f.startsWith('.analucia/evidence/');
// 'merged' when `branch` now contains origin/<into> (a merge was made); 'log' when the two orders overlap ONLY in the log, the
// lock and the evidence (one chain: FIRMAR does not merge it by itself, AMD-0036 point 5; `orders` names who is on <into>);
// 'no' when nothing was done.
function bringUpToDate(root, branch, into, ids = []) {
  const ref = `refs/remotes/origin/${into}`;
  if (git(root, ['rev-parse', '--verify', '-q', ref]).status !== 0) return { status: 'no' };
  const base = git(root, ['merge-base', 'HEAD', ref]).stdout.trim();
  if (!base) return { status: 'no' };
  const mine = changedSince(root, base, 'HEAD');
  const both = [...changedSince(root, base, ref)].filter((f) => mine.has(f));
  if (both.length) {
    if (!both.every(SHARED)) return { status: 'no' };
    const orders = [...new Set([...git(root, ['log', `${base}..${ref}`, '--format=%B']).stdout.matchAll(/^Analucia-Order:[ \t]*(\S+)[ \t]*$/gm)].map((m) => m[1]))].filter((x) => !ids.includes(x));
    return { status: 'log', orders };
  }
  if (git(root, ['status', '--porcelain', '--untracked-files=no']).stdout.trim()) return { status: 'no' };
  // OBS-257: the merge commit FIRMAR makes carries the trailer of the order it brings up to date, so the push guard accepts it.
  const message = [`Merge ${into} into ${branch} (owner, aos sign)`, '', ...ids.map((id) => `Analucia-Order: ${id}`)].join('\n');
  const m = git(root, ['merge', '-q', '-m', message, ref]);
  if (m.status !== 0) { git(root, ['merge', '--abort']); return { status: 'no' }; }
  return { status: 'merged' };
}

// Commit only the sign-off files (the log and the evidence: owner and director paths, SPEC-0004 §4) and push.
function commitSignOff(root, { t, out, push, closed, failed, reviewed }) {
  const result = { signed: closed, failed, reviewed, committed: false, pushed: false };
  if (git(root, ['rev-parse', '--is-inside-work-tree']).stdout.trim() !== 'true') {
    out(t('sign.no_git'));
    return result;
  }
  git(root, ['add', '--', '.analucia/events.jsonl', '.analucia/evidence']);
  const reviewedOrders = [...new Set(reviewed.map((r) => r.order))].filter((id) => !closed.includes(id));
  const subject = closed.length
    ? `Sign-off: close ${closed.join(', ')}${reviewed.length ? ` and ${reviewed.length} review decision(s)` : ''} (owner, aos sign)`
    : `Sign-off: ${reviewed.length} review decision(s) (owner, aos sign)`;
  const message = [subject, '', ...[...closed, ...reviewedOrders].map((id) => `Analucia-Order: ${id}`)].join('\n');
  const c = spawnSync('git', ['-C', root, 'commit', '-q', '-F', '-'], { input: `${message}\n`, encoding: 'utf8' });
  if (c.status !== 0) {
    out(t('sign.push_refused', { why: whyRefused(c) }));
    return result;
  }
  const commit = git(root, ['rev-parse', '--short', 'HEAD']).stdout.trim();
  out(t('sign.committed', { commit }));
  Object.assign(result, { committed: true, commit });
  if (!push) return result;
  const p = ownerPush(root);
  if (p.status !== 0) {
    out(t('sign.push_refused', { why: whyRefused(p) }));
    return result;
  }
  out(t('sign.pushed'));
  return { ...result, pushed: true };
}

// aos sign --install-launcher (AMD-0005 §3) keeps working: it writes FIRMAR alone, from the one launcher template
// of lib/launchers.mjs (ORD-0040 part 4).
export function installLauncher(root, { out = () => {} } = {}) {
  const t = catalog(localeOf(root));
  const written = installLaunchers(root, { only: ['FIRMAR'], locale: localeOf(root) });
  for (const { file, status } of written) out(t('sign.launcher', { file, status: t(`status.${status}`) }));
  return written.map(({ file, status }) => ({ file, status }));
}
