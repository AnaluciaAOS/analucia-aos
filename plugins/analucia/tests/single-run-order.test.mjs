// ORD-0052 part 4 (AMD-0037): an order is one run. A draft created on or after 2026-11-26 that plans its work over two or
// more runs, or keeps a spare run, is refused at placement with E_ORDER_MULTI_RUN and one line for the owner; a draft of
// one run is accepted; a draft created before the date is history and is not refused.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { autoDecide } from './decision-helper.mjs';
import { listDrafts, placeDrafts } from '../lib/drafts.mjs';
import { multiRunProblems } from '../lib/order-linter.mjs';
import { logPath } from '../lib/log.mjs';
import { ERRORS } from '../lib/errors.mjs';

const LINE = /una orden es una sola corrida; divide el alcance en dos órdenes separadas$/;

const order = (id, { created = '2026-11-26', body = 'Do the work in one run.' } = {}) => ['---', `id: ${id}`, `title: Title of ${id}`, 'kind: fix', `created: ${created}`, 'budget_max_minutes: 30', 'budget_max_attempts: 2', 'risk: low', 'cost_effect: none', 'decision: the owner asked for it', '---', '', body, '', '## Acceptance criteria', '', '- [ ] x', '', '## If this fails, do this', '', '| Check | Who | Action |', '|---|---|---|', '| the report says done | executor | write the line `OUTCOME: done` once the work is done |', ''].join('\n');
const verifyFile = (id) => `${JSON.stringify({ order: id, checks: [{ name: 'the report says done', run: 'node plugins/analucia/bin/aos.mjs check report-line .analucia/evidence/report.md "^OUTCOME: done$"', expect_exit: 0 }] }, null, 2)}\n`;

function project(id, text) {
  const root = mkdtempSync(join(tmpdir(), 'aos-one-run-'));
  const a = join(root, '.analucia');
  for (const d of ['drafts', 'evidence']) mkdirSync(join(a, d), { recursive: true });
  writeFileSync(join(a, 'project.json'), `${JSON.stringify({ wip_limit: 2, locale: 'en' })}\n`);
  writeFileSync(logPath(root), '');
  writeFileSync(join(a, 'drafts', `${id}.md`), text);
  writeFileSync(join(a, 'drafts', `${id}.request.md`), '- a point of the request => the draft');
  writeFileSync(join(a, 'drafts', `${id}.json`), verifyFile(id));
  autoDecide(root);
  return root;
}
const draftOf = (root, id) => listDrafts(root).find((d) => d.id === id);

test('a draft that names two runs is refused at placement with E_ORDER_MULTI_RUN and the one line', () => {
  for (const body of ['Run 1 does part 1. Run 2 does part 2.', '**The plan per run, fixed:** one run for the code, one for the report.', 'The second run does the tests.', '| Run | Parts |\n|---|---|\n| 1 | 1 |']) {
    const root = project('ORD-0001', order('ORD-0001', { body }));
    const d = draftOf(root, 'ORD-0001');
    assert.equal(d.ok, false, body);
    const hit = d.problems.filter((p) => /^E_ORDER_MULTI_RUN /.test(p));
    assert.equal(hit.length, 1, `${body}: ${d.problems.join('\n')}`);
    assert.match(hit[0], LINE);
    // Nothing is placed and nothing is queued.
    const res = placeDrafts(root, { ids: ['ORD-0001'] });
    assert.deepEqual(res.placed, []);
    assert.equal(res.refused.length, 1);
    assert.ok(res.refused[0].problems.some((p) => /E_ORDER_MULTI_RUN/.test(p)));
    assert.equal(existsSync(join(root, '.analucia', 'orders', 'ORD-0001.md')), false);
  }
});

test('a draft with a spare run is refused with the same error', () => {
  for (const body of ['The third attempt is spare.', 'Keep a spare run for the report.', 'A reserve run covers a failure.', 'La corrida de reserva termina el informe.']) {
    const root = project('ORD-0001', order('ORD-0001', { body }));
    const d = draftOf(root, 'ORD-0001');
    assert.ok(d.problems.some((p) => /^E_ORDER_MULTI_RUN .*una orden es una sola corrida/.test(p)), `${body}: ${d.problems.join('\n')}`);
    assert.equal(placeDrafts(root, { ids: ['ORD-0001'] }).placed.length, 0);
  }
});

test('a draft of one run is accepted, and budget_max_attempts is not a plan', () => {
  const root = project('ORD-0001', order('ORD-0001', { body: 'One run. The limit of new attempts after a failed run is budget_max_attempts. The next run, if the first fails, starts from the same order.' }));
  const d = draftOf(root, 'ORD-0001');
  assert.equal(d.problems.some((p) => /E_ORDER_MULTI_RUN/.test(p)), false, d.problems.join('\n'));
  assert.deepEqual(multiRunProblems(order('ORD-0001'), 'x'), []);
});

test('a draft created before 2026-11-26 is not refused; the date is the first day of the lock', () => {
  const text = order('ORD-0001', { created: '2026-11-25', body: 'Run 1 does part 1. Run 2 does part 2. The third attempt is spare.' });
  assert.deepEqual(multiRunProblems(text, 'x'), []);
  const root = project('ORD-0001', text);
  assert.equal(draftOf(root, 'ORD-0001').problems.some((p) => /E_ORDER_MULTI_RUN/.test(p)), false);
  assert.equal(multiRunProblems(text.replace('created: 2026-11-25', 'created: 2026-11-26'), 'x').length, 1);
});

test('the error is registered, with the director as the one who acts', () => {
  assert.equal(ERRORS.E_ORDER_MULTI_RUN.who, 'director');
});
