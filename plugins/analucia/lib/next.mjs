// One "next step" (ORD-0040 part 3): `aos next` reads the state of the project and prints exactly one line: the
// single thing that comes next and who does it, in the project's language, with the click or the command that does
// it as it can be used on this machine. It writes nothing. It reuses what already decides "who is next":
// nextActionBy (owner sheet), the queue order (lib/queue.mjs), the open runs (guards), the documents under review
// (lib/review.mjs) and the drafts (lib/drafts.mjs).
// Precedence: halt › broken log › project not initialised › drafts or orders waiting for the owner › an open run ›
// a blocked order › a queued order › nothing pending.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { ARRANQUE_REL, waitsForDt } from './arranque.mjs';
import { aosCommand } from './cli.mjs';
import { DIRECTOR_ENTRY_REL, listDrafts } from './drafts.mjs';
import { findRoot, openRuns } from './guards.mjs';
import { handoffRel } from './handoff.mjs';
import { declaredDirector } from './session-names.mjs';
import { cardMissing, firstRunLine } from './first-run.mjs';
import { repairPlan } from './log-repair.mjs';
import { blockEnded, lastPreflight } from './lifecycle.mjs';
import { launcherAt, launcherFile } from './launchers.mjs';
import { personLocale } from './locale.mjs';
import { logPath, readLog, verifyChain } from './log.mjs';
import { currentBranch, defaultBranch, pullRequestLink, signedNotOnMain } from './main-path.mjs';
import { catalog } from './onboarding.mjs';
import { nextActionBy } from './owner-sheet.mjs';
import { buildQueue } from './queue.mjs';
import { askableReviews } from './review.mjs';
import { replay } from './state.mjs';

const UNBLOCK_HINT = 'why the block has ended'; // the placeholder of the command, as the command is typed
const posix = (p) => resolve(p).split(sep).join('/');
const list = (ids, max = 3) => (ids.length > max ? `${ids.slice(0, max).join(', ')} +${ids.length - max}` : ids.join(', '));

// start: the folder to look from. explicit: `start` is the project root itself (--root), not a place to search from.
// Returns { who, key, vars, root } — the catalog key of the line and what it needs.
export function nextStep(start, { explicit = false, session = null } = {}) {
  const here = resolve(start);
  const root = explicit ? (existsSync(join(here, '.analucia')) ? here : null) : findRoot(here);
  const dir = posix(root ?? here);
  const cmd = (args) => `${aosCommand()} ${args}`;
  // ORD-0055 part 1 item 3 (OBS-221, OBS-256): every owner step names a launcher, never a command to type. When the
  // launcher is not in the project root yet, the step names it all the same and says who creates it.
  const how = (name) => {
    const file = launcherAt(root ?? here, name);
    return file ? { key: 'next.click', vars: { file, dir } } : { key: 'next.click_missing', vars: { name: launcherFile(name) } };
  };

  if (root && existsSync(join(root, '.analucia', 'HALT'))) {
    let reason = '';
    try { reason = JSON.parse(readFileSync(join(root, '.analucia', 'HALT'), 'utf8')).reason ?? ''; } catch { /* shown without a reason */ }
    return { who: 'owner', key: 'next.halt', vars: { reason }, how: how('REANUDAR', 'resume'), root };
  }
  if (root && existsSync(logPath(root))) {
    const broken = verifyChain(readFileSync(logPath(root)));
    // ORD-0042 part 4: when only uncommitted session lines are affected, the owner repairs it by a click.
    if (broken && repairPlan(root).repairable) return { who: 'owner', key: 'next.broken_repairable', vars: { line: broken.line, code: broken.code }, how: how('REPARAR', 'repair-log'), root };
    if (broken) return { who: 'director', key: 'next.broken_log', vars: { line: broken.line, code: broken.code, cmd: cmd('verify-log') }, root };
  }
  if (!root || !existsSync(logPath(root))) {
    if (launcherAt(root ?? here, 'INICIAR')) return { who: 'owner', key: 'next.init', vars: { dir }, how: how('INICIAR', 'init'), root };
    return { who: 'anyone', key: 'next.install_launchers', vars: { dir, cmd: cmd('launchers install') }, root };
  }

  // ORD-0078: the start text of the DT was written and the DT has not presented a draft yet: the owner gives it to him.
  if (waitsForDt(root)) return { who: 'owner', key: 'next.give_dt', vars: { file: ARRANQUE_REL }, root };

  const { events } = readLog(root);
  const state = replay(events);
  const orders = state.orders;
  const ids = (s) => Object.keys(orders).filter((id) => orders[id].state === s).sort();

  // Waiting for the owner: drafts to place, finished orders to sign, documents to review — all in `aos sign`.
  const drafts = listDrafts(root);
  const ready = drafts.filter((d) => d.ok).map((d) => d.id);
  const toSign = [...ids('delivered'), ...ids('verified')].sort();
  const reviews = askableReviews(root, events); // ORD-0071 part 2 (OBS-292): only what FIRMAR would ask about now
  if (ready.length || toSign.length || reviews.length) {
    const what = [];
    if (ready.length) what.push({ key: 'next.what_drafts', vars: { n: ready.length, ids: list(ready) } });
    if (toSign.length) what.push({ key: 'next.what_orders', vars: { n: toSign.length, ids: list(toSign) } });
    if (reviews.length) what.push({ key: 'next.what_reviews', vars: { n: reviews.length } });
    return { who: 'owner', key: 'next.sign', vars: {}, what, how: how('FIRMAR', 'sign'), root };
  }
  const asks = Object.keys(state.asks).filter((id) => state.asks[id].status === 'open').sort();
  if (asks.length) {
    const file = launcherAt(root, 'IMPORTAR');
    const drop = file ? { key: 'next.click_drop', vars: { file, dir } } : { key: 'next.drop_missing', vars: { name: launcherFile('IMPORTAR') } };
    return { who: 'owner', key: 'next.asks', vars: { n: asks.length, ids: list(asks) }, how: drop, root };
  }

  const open = openRuns(events);
  if (open.length) {
    const { id, run } = open[0];
    // ORD-0043 part 5: an executor session that is not the owner of the open run takes it, after reading the handoff.
    const owner = open[0].session;
    if (session && owner && owner !== session && !declaredDirector(root, session, events)) {
      return { who: 'executor', key: 'next.take_run', vars: { id, run: run ?? '?', session: owner, handoff: handoffRel(id), cmd: cmd(`run take ${id}`) }, root };
    }
    return { who: 'executor', key: 'next.open_run', vars: { id, run: run ?? '?', cmd: cmd(`run finish ${id} --outcome <outcome> --evidence .analucia/evidence/${id}/report.md`) }, root };
  }
  // ORD-0043 part 6: an order the owner sent back for corrections is active with no open run.
  const back = ids('active')[0];
  if (back) return { who: 'executor', key: 'next.rework', vars: { id: back, cmd: cmd(`run start ${back}`) }, root };
  const blocked = ids('blocked');
  // ORD-0042 part 2: a blocked order whose block has ended is the executor's to continue, with the command.
  for (const id of blocked) {
    const ended = blockEnded(events, id);
    if (ended) return { who: 'executor', key: 'next.block_ended', vars: { id, cmd: cmd(`resume-order ${id}`) }, why: ended.by === 'ask' ? { key: 'next.ended_ask', vars: { ref: ended.ref } } : { key: 'next.ended_amendment', vars: { ref: ended.ref ?? '' } }, root };
  }
  if (blocked.length) {
    const id = blocked[0];
    const who = nextActionBy(orders[id]);
    // ORD-0043 part 3: the exact line — what it waits for (the recorded reason) and the command that takes it out.
    return { who, key: 'next.blocked', vars: { who, id, by: orders[id].blocked_by ?? orders[id].reason ?? '', cmd: cmd(`resume-order ${id} --reason "<${UNBLOCK_HINT}>"`) }, root };
  }
  const notReady = drafts.filter((d) => !d.ok).map((d) => d.id);
  if (notReady.length) return { who: 'director', key: 'next.fix_drafts', vars: { n: notReady.length, ids: list(notReady), cmd: cmd('drafts') }, root };
  const queue = buildQueue(root, orders);
  const paused = queue.find((q) => q.state === 'paused');
  const queued = queue.find((q) => q.state === 'queued');
  // ORD-0042 part 2: a queued order whose last recorded preflight failed has nothing to start: the director is told.
  const pre = queued ? lastPreflight(root, queued.id) : null;
  if (queued && pre?.result === 'failed') return { who: 'director', key: 'next.preflight_failed', vars: { id: queued.id, evidence: pre.evidence, cmd: cmd(`preflight ${queued.id}`) }, root };
  // ORD-0051 part 5 item 3 (OBS-255): a queued order with no run, no run open and no card: the director opens the card now.
  // ORD-0055 part 1 item 5: not when the card was already proposed with the draft (the owner's click is what waits).
  if (queued && session && declaredDirector(root, session, events) && cardMissing(root, events)?.id === queued.id) return { who: 'director', key: 'next.first_run_card', vars: { id: queued.id }, root };
  if (queued && orders[queued.id]?.last_outcome === 'parts_cap') return { who: 'executor', key: 'next.queued_parts_cap', vars: { id: queued.id, continues: queued.continues, title: queued.title, cmd: cmd(`run start ${queued.id}`) }, root };
  if (queued) return { who: 'executor', key: 'next.queued', vars: { id: queued.id, continues: queued.continues, title: queued.title, cmd: cmd(`run start ${queued.id}`) }, root };
  if (paused) return { who: 'executor', key: 'next.paused', vars: { id: paused.id, cmd: cmd(`resume-order ${paused.id}`) }, root };
  // ORD-0056 part 2 item 2 (OBS-262): a signed order whose work is not on the default branch yet: the owner has two ways, FIRMAR
  // (it offers the step again) and the pull-request link; never a dated cherry-pick, a forced push or --no-verify.
  const unmerged = signedNotOnMain(root);
  if (unmerged.length) {
    const branch = currentBranch(root);
    const into = defaultBranch(root);
    const url = pullRequestLink(root, { branch, into });
    return { who: 'owner', key: url ? 'next.pr_link' : 'next.unmerged', vars: { ids: list(unmerged), branch, into, url: url ?? '' }, how: how('FIRMAR', 'sign'), root };
  }
  return { who: 'owner', key: 'next.nothing', vars: { entry: DIRECTOR_ENTRY_REL }, root };
}

// The one line, in the project's language (the same fallback as every other line printed for a person).
export function nextLine(start, { explicit = false, locale, session = null } = {}) {
  let step;
  try {
    step = nextStep(start, { explicit, session: typeof session === 'string' && session ? session : null });
  } catch (x) {
    // A log that cannot even be read is a broken log.
    step = { who: 'director', key: 'next.broken_log', vars: { line: '?', code: x.code ?? 'E_JSON', cmd: `${aosCommand()} verify-log` }, root: null };
  }
  const t = catalog(locale ?? personLocale(step.root));
  const vars = { ...step.vars };
  if (step.how) vars.how = t(step.how.key, step.how.vars);
  if (step.why) vars.why = t(step.why.key, step.why.vars).trim();
  if (vars.continues) vars.id = `${vars.id} (${t('queue.continues')} ${vars.continues})`; // the earlier record it continues (AMD-0015 §2)
  if (step.what) vars.what = step.what.map((w) => t(w.key, w.vars)).join('; ');
  if (step.key === 'next.first_run_card') vars.line = firstRunLine(t, step.vars.id);
  return t(step.key, vars).replace(/\s*\r?\n\s*/g, ' ').trim();
}
