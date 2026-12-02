// ORD-0060 part 1 (OBS-227, OBS-230): what the owner is told is true. `reportClaimProblems` refuses a report whose
// touches line, suite total or claim of an owner acceptance the log and the recorded suite call contradict.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { appendEvent, logPath } from '../lib/log.mjs';
import { recordSuiteCall } from '../lib/not-worse.mjs';
import { reportCheck, reportClaimProblems } from '../lib/report.mjs';

const ID = 'ORD-0001';
const report = (...lines) => ['# report', '', ...lines, '', '## Evidencia', '', 'x', '', 'Work: complete', 'OUTCOME: done', ''].join('\n');

// A project whose log has the owner's decision and two more moments of his (two other moments): three touches.
function scratch({ review = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'aos-true-'));
  mkdirSync(join(root, '.analucia', 'evidence', ID), { recursive: true });
  writeFileSync(join(root, '.analucia', 'project.json'), '{"wip_limit":1,"locale":"en"}\n');
  writeFileSync(logPath(root), '');
  const at = (min) => new Date(Date.UTC(2026, 11, 1, 15, min)).toISOString();
  appendEvent(root, { type: 'decision.recorded', actor: 'owner', subject: ID, payload: { text: 'x', orders: [ID] } }, { now: new Date(at(0)) });
  appendEvent(root, { type: 'operation.logged', actor: 'owner', payload: { operation: 'other_moment' } }, { now: new Date(at(1)) });
  appendEvent(root, { type: 'operation.logged', actor: 'owner', payload: { operation: 'another_moment' } }, { now: new Date(at(2)) });
  if (review) appendEvent(root, { type: 'review.decision', actor: 'owner', subject: ID, payload: { path: 'x.md', decision: 'approve', note: '', sha256: 'a'.repeat(64), order: ID } }, { now: new Date(at(3)) });
  return root;
}
const suite = (root, tests) => recordSuiteCall(root, ID, { ran: Object.keys(tests).length, tests });
const problems = (root, ...lines) => reportClaimProblems(root, ID, { text: report(...lines) });

test('touches: a report that says 0 when the log shows more is refused with the figure and its kinds', () => {
  const root = scratch();
  const p = problems(root, 'Touches of this order: 0 (target 2)');
  assert.equal(p.length, 1);
  assert.match(p[0].found, /the log shows 3 \(ask 1, sign 0, run clicks 0, corrections 0, other 2\)/);
  assert.match(p[0].who, /executor/);
});

test('touches: the figure the log gives is accepted; no touches line is not refused for that', () => {
  const root = scratch();
  const total = reportClaimProblems(root, ID, { text: report('Touches of this order: 0 (target 2)') })[0].found.match(/shows (\d+)/)[1];
  assert.deepEqual(problems(root, `Touches of this order: ${total} (target 2)`), []);
  assert.deepEqual(problems(root), []);
});

test('suite total: a total different from the recorded call is refused, the same one is accepted', () => {
  const root = scratch();
  suite(root, { a: 'pass', b: 'pass', c: 'fail' });
  const p = problems(root, 'Suite total: 3 tests in one call, 3 passed, 0 failed');
  assert.equal(p.length, 1);
  assert.match(p[0].found, /recorded 3 tests, 2 passed, 1 failed/);
  assert.deepEqual(problems(root, 'Suite total: 3 tests in one call, 2 passed, 1 failed'), []);
});

test('suite total: with no recorded whole-suite call the line is refused', () => {
  const root = scratch();
  const p = problems(root, 'Suite total: 3 tests in one call, 3 passed, 0 failed');
  assert.equal(p.length, 1);
  assert.match(p[0].found, /no whole-suite call is recorded for this order/);
});

test('acceptance: "el dueño aprobó" with no review event is refused, and accepted once the event exists', () => {
  const without = scratch();
  for (const sentence of ['El dueño aprobó el diseño.', 'El dueño aceptó la corrección.', 'El dueño vio el resultado.', 'The owner approved it.', 'The owner accepted the plan.']) {
    assert.equal(problems(without, sentence).length, 1, sentence);
  }
  assert.deepEqual(problems(scratch({ review: true }), 'El dueño aprobó el diseño.'), []);
});

test('acceptance: what the report asks the owner to accept is not a claim that he did', () => {
  const root = scratch();
  assert.deepEqual(problems(root, 'Te pido al dueño aprobar el diseño.', 'Pide al dueño aprobar la corrección.', 'Asks the owner to accept the plan.'), []);
});

test('reportCheck carries the claims, and an honest report has none', () => {
  const root = scratch();
  writeFileSync(join(root, '.analucia', 'evidence', ID, 'report.md'), report('El dueño aprobó todo.'));
  assert.equal(reportCheck(root, ID).claims.length, 1);
  writeFileSync(join(root, '.analucia', 'evidence', ID, 'report.md'), report('Pide al dueño aprobar todo.'));
  assert.deepEqual(reportCheck(root, ID).claims, []);
});
