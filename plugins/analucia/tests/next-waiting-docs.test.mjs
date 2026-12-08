// ORD-0071 part 2 (OBS-292): `next` and the dispatcher count as waiting for the owner only the documents FIRMAR would ask
// about now. The order that resolves the waiting documents gets its card; a document that needs a decision keeps holding.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { planNext } from '../lib/dispatch.mjs';
import { appendEvent, logPath } from '../lib/log.mjs';
import { nextStep } from '../lib/next.mjs';
import { askableReviews, requestReview, waitingReviews } from '../lib/review.mjs';

const PATH = [['draft', 'ready', 'director'], ['ready', 'queued', 'director'], ['queued', 'active', 'executor'], ['active', 'delivered', 'executor'], ['delivered', 'verified', 'system'], ['verified', 'closed', 'owner']];
const DOC = '# Nota\n\nAlgo.\n\n## Decisiones\n\nNinguna\n';

function project() {
  const root = mkdtempSync(join(tmpdir(), 'aos-waiting-'));
  for (const d of ['orders', 'evidence', 'verify']) mkdirSync(join(root, '.analucia', d), { recursive: true });
  writeFileSync(join(root, '.analucia', 'project.json'), '{"wip_limit":1,"locale":"es"}\n');
  writeFileSync(logPath(root), '');
  return root;
}
// An order taken to `state`; `names`: the documents its order file names (its scope).
function order(root, id, state, names = []) {
  writeFileSync(join(root, '.analucia', 'orders', `${id}.md`), ['---', `id: ${id}`, `title: Title of ${id}`, 'kind: fix', 'created: 2026-11-14', 'budget_max_minutes: 30', 'budget_max_attempts: 3', '---', '', ...names, ''].join('\n'));
  appendEvent(root, { type: 'record.created', actor: 'director', subject: id });
  for (const [from, to, actor] of PATH) {
    if (to === 'delivered') {
      appendEvent(root, { type: 'run.started', actor: 'executor', subject: id, payload: { run: 1 } });
      appendEvent(root, { type: 'run.finished', actor: 'executor', subject: id, payload: { run: 1, outcome: 'done', evidence: 'report.md' } });
    }
    appendEvent(root, { type: 'order.state_changed', actor, subject: id, payload: { from, to } });
    if (to === state) break;
  }
}
const document = (root, rel, id) => {
  writeFileSync(join(root, rel), DOC);
  requestReview(root, rel, { order: id });
};
const step = (root) => nextStep(root, { explicit: true });

test('documents that wait for the queued order give its card', () => {
  const root = project();
  order(root, 'ORD-0001', 'closed');
  document(root, 'a.md', 'ORD-0001');
  document(root, 'b.md', 'ORD-0001');
  order(root, 'ORD-0002', 'queued', ['a.md', 'b.md']);
  assert.equal(waitingReviews(root).length, 2);
  assert.deepEqual(askableReviews(root), []);
  assert.equal(step(root).key, 'next.queued');
  assert.equal(step(root).vars.id, 'ORD-0002');
  assert.equal(planNext(root).action, 'session');
});

test('a document of an open delivered order still sends the owner to FIRMAR', () => {
  const root = project();
  order(root, 'ORD-0001', 'delivered');
  document(root, 'a.md', 'ORD-0001');
  const s = step(root);
  assert.equal(s.who, 'owner');
  assert.equal(s.key, 'next.sign');
  assert.ok(s.what.some((w) => w.key === 'next.what_reviews' && w.vars.n === 1));
});

test('a document of a closed order that nothing claims does not hold', () => {
  const root = project();
  order(root, 'ORD-0001', 'closed');
  document(root, 'a.md', 'ORD-0001');
  order(root, 'ORD-0002', 'queued');
  assert.equal(waitingReviews(root).length, 1);
  assert.equal(step(root).key, 'next.queued');
  assert.equal(planNext(root).action, 'session');
});

test('both kinds together hold: the document that needs a decision keeps the card back', () => {
  const root = project();
  order(root, 'ORD-0001', 'closed');
  document(root, 'a.md', 'ORD-0001');
  order(root, 'ORD-0002', 'queued', ['a.md']);
  order(root, 'ORD-0003', 'queued');
  document(root, 'b.md', 'ORD-0003');
  assert.deepEqual(askableReviews(root).map((d) => d.path), ['b.md']);
  const s = step(root);
  assert.equal(s.key, 'next.sign');
  assert.deepEqual(s.what.map((w) => [w.key, w.vars.n]), [['next.what_reviews', 1]]);
  assert.equal(planNext(root).action, 'owner');
});
