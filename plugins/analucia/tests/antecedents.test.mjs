// ORD-0085: aos antecedents on temporary projects built at run time. Each query leaves the tree as it was.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { antecedents } from '../lib/antecedents.mjs';

const AOS = fileURLToPath(new URL('../bin/aos.mjs', import.meta.url));

function project({ code = null, orders = {}, amendments = {}, evidence = {} } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'antecedents-'));
  const a = join(root, '.analucia');
  mkdirSync(join(a, 'orders'), { recursive: true });
  if (code) writeFileSync(join(a, 'project.json'), JSON.stringify({ project_code: code }));
  const lines = [];
  let n = 0;
  const ev = (type, subject, payload) => lines.push(JSON.stringify({ ts: `2026-01-01T00:00:${String(n++).padStart(2, '0')}.000-05:00`, type, actor: 'system', subject, payload }));
  for (const [id, o] of Object.entries(orders)) {
    writeFileSync(join(a, 'orders', `${id}.md`), `---\nid: ${id}\ntitle: ${o.title ?? 'untitled'}\n${o.continues ? `continues: ${o.continues}\n` : ''}---\n\nbody\n`);
    ev('record.created', id, {});
    for (const s of o.path ?? []) ev('order.state_changed', id, { to: s, ...(s === 'superseded' ? { superseded_by: o.successor } : {}) });
  }
  for (const [id, amends] of Object.entries(amendments)) {
    mkdirSync(join(a, 'amendments'), { recursive: true });
    writeFileSync(join(a, 'amendments', `${id}.md`), `---\nid: ${id}\ntitle: change\namends: ${amends}\n---\n`);
  }
  for (const [id, files] of Object.entries(evidence)) {
    mkdirSync(join(a, 'evidence', id), { recursive: true });
    for (const f of files) writeFileSync(join(a, 'evidence', id, f), 'x');
  }
  writeFileSync(join(a, 'events.jsonl'), `${lines.join('\n')}\n`);
  return root;
}
const snapshot = (dir) => readdirSync(dir, { recursive: true }).sort().map((f) => { const p = join(dir, f); return `${f}:${statSync(p).isFile() ? readFileSync(p, 'utf8') : 'dir'}`; }).join('\n');
const unchanged = (root, request) => {
  const before = snapshot(root);
  antecedents(root, request);
  spawnSync(process.execPath, [AOS, 'antecedents', request, '--json', '--root', root], { encoding: 'utf8' });
  assert.equal(snapshot(root), before, 'the project tree must be unchanged after the query');
};
const ACTIVE = ['ready', 'queued', 'active'];
const CLOSED = [...ACTIVE, 'delivered', 'verified', 'closed'];

test('antecedents: a project with no core/ and no amendments answers with what exists (closed -> linked_order, blocked -> amendment)', () => {
  const root = project({ orders: { 'ORD-0001': { title: 'first', path: CLOSED }, 'ORD-0002': { title: 'second', path: [...ACTIVE, 'blocked'] } }, evidence: { 'ORD-0001': ['report.md'] } });
  const r = antecedents(root, 'ORD-0001');
  assert.equal(r.recommendation.action, 'linked_order');
  assert.deepEqual(r.entries.map((e) => [e.path, e.state, e.relation]), [['.analucia/orders/ORD-0001.md', 'closed', 'exact'], ['.analucia/evidence/ORD-0001/report.md', 'closed', 'evidence']]);
  assert.ok(r.entries.every((e) => e.path && e.state && e.relation && e.reason));
  assert.equal(antecedents(root, 'ORD-0002').recommendation.action, 'amendment');
  unchanged(root, 'ORD-0001');
});

test('antecedents: a superseded order shows its successor (use_successor)', () => {
  const root = project({ orders: { 'ORD-0001': { path: [...ACTIVE, 'superseded'], successor: 'ORD-0002' }, 'ORD-0002': { path: ACTIVE, continues: 'ORD-0001' } } });
  const r = antecedents(root, 'ORD-0001');
  assert.equal(r.recommendation.action, 'use_successor');
  assert.ok(r.entries.some((e) => e.relation === 'superseded_by' && e.path.endsWith('ORD-0002.md')));
  assert.ok(r.entries.some((e) => e.relation === 'continued_by' && e.path.endsWith('ORD-0002.md')));
  unchanged(root, 'ORD-0001');
});

test('antecedents: an ambiguous reference (only phases) shows both and says review', () => {
  const root = project({ orders: { 'ORD-0002.A': { path: ACTIVE }, 'ORD-0002.B': { path: ACTIVE } } });
  const r = antecedents(root, 'ORD-0002');
  assert.equal(r.entries.length, 2);
  assert.deepEqual(r.recommendation, { action: 'review', reason: 'ambiguous_reference' });
  unchanged(root, 'ORD-0002');
});

test('antecedents: an ID of another project is a foreign_reference with 0 entries', () => {
  const root = project({ code: 'DEMO', orders: { 'DEMO-0001': { path: ACTIVE } } });
  const r = antecedents(root, 'OTRO-0001');
  assert.equal(r.entries.length, 0);
  assert.deepEqual(r.recommendation, { action: 'review', reason: 'foreign_reference' });
  assert.equal(antecedents(root, 'DEMO-0001').recommendation.action, 'amendment');
  unchanged(root, 'OTRO-0001');
});

test('antecedents: unknown reference, amendment link and words', () => {
  const root = project({ orders: { 'ORD-0001': { title: 'export the report as pdf', path: ACTIVE } }, amendments: { 'AMD-0001': '[ORD-0001]' } });
  assert.deepEqual(antecedents(root, 'ORD-0009').recommendation, { action: 'review', reason: 'reference_not_found' });
  assert.ok(antecedents(root, 'ORD-0001').entries.some((e) => e.relation === 'amends'));
  assert.ok(antecedents(root, 'export report pdf please').entries.some((e) => e.relation === 'words'));
  assert.deepEqual(antecedents(root, 'nothing similar here').recommendation, { action: 'review', reason: 'no_match' });
  unchanged(root, 'export report pdf');
});
