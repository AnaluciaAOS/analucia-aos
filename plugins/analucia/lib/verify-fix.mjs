// ORD-0082 parts 5 and 6 (OBS-302, OBS of 2026-12-19): the two authorized ways out for a check that is wrong and for an order
// that cannot move. Both are the director's, with the owner's words quoted; both leave one event with what changed.
//   aos verify-fix <order> --check "<exact name>" --run "<new command>" --decision "<owner words>"
//   aos order withdraw <order> --reason "completed by evidence ORD-NNNN | superseded by ORD-NNNN" --decision "<owner words>"
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { refuseForbidden } from './denylist.mjs';
import { readProject } from './cost.mjs';
import { declaredExecutor } from './executor-lane.mjs';
import { findBash } from './lifecycle.mjs';
import { appendEvent, readLog, timestampFor } from './log.mjs';
import { deniedCommandProblems } from './order-linter.mjs';
import { writeLockEntry } from './orders-from-decisions.mjs';
import { RuleError, replay } from './state.mjs';
import { RECORD_ID_RE } from './enums.mjs';
import { LOCK_REL, readLock } from './lock.mjs';

const ORDER_RE = /^[A-Z]{2,5}(?:-[A-Z]+)?-\d{4}$/;
const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

// What both commands share: an executor session is refused, the owner's words are required (and carry no secret), the
// order must exist. Returns the order's derived state.
function gate(root, order, { decision, agent, command }) {
  if (declaredExecutor(root, agent?.session)) throw new RuleError('E_EXECUTOR_LANE', `this session declared the role executor: ${command} is the director's, with the owner's words. Nothing was changed`);
  if (!ORDER_RE.test(String(order ?? ''))) throw new RuleError('E_NO_ORDER', `${command} needs an order ID such as ORD-0001`);
  if (!norm(decision)) throw new RuleError('E_NO_DECISION', `${command} needs --decision "<the owner's words>", quoted as he said them: without his words nothing is changed`);
  refuseForbidden(root, readProject(root) ?? {}, [norm(decision)], command);
  const state = replay(readLog(root).events).orders[order];
  if (!state) throw new RuleError('E_NO_ORDER', `${order} is not an order of this project (no record in the event log)`);
  return state;
}

// aos verify-fix. Changes only the `run` of one check of the order's verify file; returns { history, old, run, check }.
export function verifyFix(root, order, { check, run, decision, expectExit, newName, agent, now = new Date() } = {}) {
  const state = gate(root, order, { decision, agent, command: 'aos verify-fix' });
  if (['closed', 'rejected', 'superseded', 'cancelled'].includes(state.state)) throw new RuleError('E_TRANSITION', `${order} is "${state.state}": its checks no longer matter`);
  if (!norm(check) || !norm(run)) throw new RuleError('E_FIELD_TYPE', 'aos verify-fix needs --check "<exact name of the check>" and --run "<the new command>"');
  const rel = `.analucia/verify/${order}.json`;
  const path = join(root, rel);
  if (!existsSync(path)) throw new RuleError('E_FILE_MISSING', `${rel} does not exist`);
  const oldText = readFileSync(path, 'utf8');
  let file;
  try { file = JSON.parse(oldText.replace(/^﻿/, '')); } catch (x) { throw new RuleError('E_JSON', `${rel} is not JSON: ${x.message}`); }
  const rows = [...(file.preflight ?? []), ...(file.checks ?? [])].filter((c) => c?.name === check);
  if (rows.length !== 1) throw new RuleError('E_VERIFY_FIX', rows.length ? `${rows.length} checks are named ${JSON.stringify(check)}: a correction changes one` : `${order} has no check named ${JSON.stringify(check)}: the name is typed exactly, and a correction never renames a check. Nothing was changed`);
  const [row] = rows;
  const wanted = expectExit === undefined || expectExit === null ? null : Number(expectExit);
  const expect = Number.isInteger(row.expect_exit) ? row.expect_exit : 0;
  if (wanted !== null && wanted !== expect) throw new RuleError('E_VERIFY_FIX', `${JSON.stringify(check)} expects exit ${expect}; a correction never changes the expected exit (asked for ${expectExit}). Nothing was changed`);
  if (newName !== undefined && newName !== null && newName !== check) throw new RuleError('E_VERIFY_FIX', `a correction never renames a check (asked for ${JSON.stringify(newName)}). Nothing was changed`);
  const newRun = String(run);
  const denied = deniedCommandProblems([newRun], null, `verify-fix of ${order}`, { root });
  if (denied.length) throw new RuleError('E_DENIED_COMMAND', denied[0].replace(/^E_DENIED_COMMAND /, ''));
  const parse = spawnSync(findBash(), ['-n', '-c', newRun], { encoding: 'utf8' });
  if (parse.status !== 0) throw new RuleError('E_VERIFY_FIX', `the new command does not parse (bash -n): ${(parse.stderr || '').trim().split('\n').at(-1)}. Nothing was changed`);
  if (!readLock(root)?.files?.[rel]) throw new RuleError('E_VERIFY_FIX', `${rel} is not listed in ${LOCK_REL}: a correction refreshes a line that exists`);
  const oldRun = row.run;
  row.run = newRun;
  const indent = /^\n?([ \t]+)"/m.exec(oldText)?.[1] ?? ' ';
  const text = `${JSON.stringify(file, null, indent)}${oldText.endsWith('\n') ? '\n' : ''}`;
  const stamp = timestampFor(root, now).replace(/[^0-9A-Za-z]+/g, '-').replace(/-$/, '');
  mkdirSync(join(root, '.analucia', 'verify', `${order}.history`), { recursive: true });
  const historyRel = `.analucia/verify/${order}.history/${stamp}.json`;
  writeFileSync(join(root, historyRel), oldText);
  writeFileSync(path, text);
  writeLockEntry(root, rel, Buffer.from(text.replace(/\r\n/g, '\n'), 'utf8'), now);
  appendEvent(root, { type: 'operation.logged', actor: 'director', subject: order, agent, payload: { operation: 'verify.fixed', check, old_run: oldRun, new_run: newRun, expect_exit: expect, decision: norm(decision), history: historyRel } }, { now });
  return { history: historyRel, old: oldRun, run: newRun, check };
}

// The corrections of one order, oldest first: [{ date, decision, check }]. FIRMAR prints each.
export function correctionsOf(events, order) {
  return events.filter((e) => e.type === 'operation.logged' && e.subject === order && e.payload?.operation === 'verify.fixed')
    .map((e) => ({ date: String(e.ts).slice(0, 10), decision: e.payload.decision, check: e.payload.check }));
}

// aos order withdraw. queued or blocked -> superseded, with the reason and the owner's words; never changes runs or budget.
export function orderWithdraw(root, order, { reason, decision, agent, now = new Date() } = {}) {
  const state = gate(root, order, { decision, agent, command: 'aos order withdraw' });
  if (!['queued', 'blocked', 'delivered'].includes(state.state)) throw new RuleError('E_TRANSITION', `${order} is "${state.state}": only a "queued", "blocked" or "delivered" order is withdrawn (an active or verified one is not). Nothing was changed`);
  const m = /^(completed by evidence|superseded by)\s+(\S+)$/.exec(norm(reason));
  if (!m || !RECORD_ID_RE.test(m[2])) throw new RuleError('E_FIELD_TYPE', 'aos order withdraw needs --reason "completed by evidence ORD-NNNN" or "superseded by ORD-NNNN"');
  if (m[2] === order) throw new RuleError('E_FIELD_TYPE', `${order} cannot be replaced by itself`);
  if (!replay(readLog(root).events).records[m[2]]) throw new RuleError('E_NO_ORDER', `${m[2]} is not a record of this project: name the order that completed or replaced ${order}`);
  // ORD-0083 part 3: a delivered order leaves with the commit of its evidence named; the evidence stays where it is.
  let evidenceCommit = null;
  if (state.state === 'delivered') {
    const ev = [...(state.evidence ?? [])].reverse();
    evidenceCommit = ev.find((x) => x.commit)?.commit ?? null;
    if (!evidenceCommit && ev[0]?.path) {
      const g = spawnSync('git', ['-C', root, 'log', '-1', '--format=%H', '--', ev[0].path], { encoding: 'utf8' });
      evidenceCommit = g.status === 0 && g.stdout.trim() ? g.stdout.trim() : null;
    }
    if (!evidenceCommit) throw new RuleError('E_TRANSITION', `${order} is delivered but the commit of its evidence is not known: commit the evidence first. Nothing was changed`);
  }
  appendEvent(root, { type: 'order.state_changed', actor: 'director', subject: order, agent, payload: { from: state.state, to: 'superseded', reason: norm(reason), superseded_by: m[2], decision: norm(decision), ...(evidenceCommit ? { evidence_commit: evidenceCommit, evidence_kept: true } : {}) } }, { now });
  return { from: state.state, by: m[2], reason: norm(reason) };
}
