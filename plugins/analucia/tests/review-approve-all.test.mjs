// ORD-0069 part 4 (OBS-286): the documents of one order are approved with one answer, one decision per document bound
// to its own content; each is labelled and recorded with the order that changed it, never an earlier closed one.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { close, verify } from '../lib/lifecycle.mjs';
import { hashLF } from '../lib/lock.mjs';
import { appendEvent, logPath, readLog } from '../lib/log.mjs';
import { catalog } from '../lib/onboarding.mjs';
import { decideReview, fileHash, requestReview, reviewDocuments, reviewState } from '../lib/review.mjs';
import { waitingFor } from '../lib/waiting.mjs';

const AOS = fileURLToPath(new URL('../bin/aos.mjs', import.meta.url));
const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
delete env.CLAUDE_PROJECT_DIR;
delete env.CLAUDE_CODE_SESSION_ID;
const aos = (root, args) => spawnSync(process.execPath, [AOS, ...args, '--root', root], { encoding: 'utf8', input: '', env });

const order = (id) => ['---', `id: ${id}`, `title: Orden ${id}`, 'kind: fix', 'created: 2026-11-14', 'budget_max_minutes: 30', 'budget_max_attempts: 3', 'risk: low', 'cost_effect: none', '---', '', '## Acceptance criteria', '', '- [ ] x', ''].join('\n');
const doc = (title, body = 'Un texto.') => `# ${title}\n\n${body}\n\n## Decisiones\n\nNinguna\n`;

function project(ids) {
  const root = mkdtempSync(join(tmpdir(), 'aos-all-'));
  const a = join(root, '.analucia');
  for (const d of ['orders', 'verify', 'evidence', 'drafts']) mkdirSync(join(a, d), { recursive: true });
  mkdirSync(join(root, 'docs'), { recursive: true });
  writeFileSync(join(a, 'project.json'), '{"wip_limit":3,"locale":"es"}\n');
  writeFileSync(logPath(root), '');
  const files = {};
  for (const id of ids) {
    writeFileSync(join(a, 'orders', `${id}.md`), order(id));
    writeFileSync(join(a, 'verify', `${id}.json`), JSON.stringify({ order: id, checks: [{ name: 'la prueba', run: 'exit 0', expect_exit: 0 }] }));
    for (const rel of [`.analucia/orders/${id}.md`, `.analucia/verify/${id}.json`]) files[rel] = hashLF(readFileSync(join(root, rel)));
    appendEvent(root, { type: 'record.created', actor: 'director', subject: id });
    appendEvent(root, { type: 'order.state_changed', actor: 'director', subject: id, payload: { from: 'draft', to: 'ready' } });
    appendEvent(root, { type: 'order.state_changed', actor: 'director', subject: id, payload: { from: 'ready', to: 'queued' } });
  }
  writeFileSync(join(a, 'director.lock'), JSON.stringify({ files }));
  return root;
}
const request = (root, file, id, text) => { writeFileSync(join(root, file), text); return requestReview(root, file, { order: id }); };
const decisions = (root) => readLog(root).events.filter((e) => e.type === 'review.decision');
function four(root) {
  for (const n of [1, 2, 3, 4]) request(root, `docs/d${n}.md`, 'ORD-0001', doc(`Documento ${n}`, `Texto ${n}.`));
}
// The owner answers each question with the next answer of the list; `before` runs when a question is asked.
async function firmar(root, answers, { id = 'ORD-0001', before = () => {} } = {}) {
  const lines = [];
  const asked = [];
  const queue = [...answers];
  const ask = async (q) => { asked.push(q); lines.push(`? ${q}`); before(q); return queue.shift() ?? ''; };
  const made = await reviewDocuments(root, { t: catalog('es'), order: id, announce: false, ask, out: (s) => lines.push(s) });
  return { lines, asked, made };
}

test('four documents of one order: all shown first, approved with one answer, four decisions each bound to its content', async () => {
  const root = project(['ORD-0001']);
  four(root);
  const r = await firmar(root, ['todos']);
  assert.equal(r.asked.length, 1);
  assert.equal(r.asked[0], 'Escribe TODOS para aprobar los 4 documentos de ORD-0001, o UNO para decidirlos uno a uno (Enter = decidirlos todos después): ');
  const question = r.lines.findIndex((l) => l.startsWith('? '));
  for (const n of [1, 2, 3, 4]) {
    const title = r.lines.indexOf(`Documento: Documento ${n} (orden ORD-0001)`);
    assert.ok(title >= 0 && title < question, `Documento ${n} is shown before the question`);
    assert.ok(r.lines.indexOf(`  en breve: Texto ${n}.`) < question);
  }
  const log = decisions(root);
  assert.equal(log.length, 4);
  for (const e of log) {
    assert.equal(e.payload.decision, 'approve');
    assert.equal(e.payload.sha256, fileHash(root, e.payload.path));
    assert.equal(e.subject, 'ORD-0001');
  }
  assert.equal(new Set(log.map((e) => e.payload.sha256)).size, 4);
  assert.equal(r.made.length, 4);
});

test('one by one asks each document; an unknown word asks again; a comment is given there', async () => {
  const root = project(['ORD-0001']);
  four(root);
  const r = await firmar(root, ['aprobar', 'uno', 'aprobar', 'comentar cambia el segundo texto', '', 'aprobar']);
  assert.ok(r.lines.includes('  Escribe TODOS o UNO, o pulsa Enter.'));
  assert.equal(r.asked.length, 6);
  assert.deepEqual(decisions(root).map((e) => [e.payload.path, e.payload.decision]), [['docs/d1.md', 'approve'], ['docs/d2.md', 'comment'], ['docs/d4.md', 'approve']]);
});

test('an empty answer leaves all of them for later', async () => {
  const root = project(['ORD-0001']);
  four(root);
  const r = await firmar(root, ['']);
  assert.equal(r.asked.length, 1);
  assert.deepEqual(r.made, []);
  assert.equal(decisions(root).length, 0);
  assert.equal(reviewState(root).filter((d) => d.status === 'waiting').length, 4);
});

test('a document changed after it was shown is not approved; the others are', async () => {
  const root = project(['ORD-0001']);
  four(root);
  const r = await firmar(root, ['TODOS'], { before: () => writeFileSync(join(root, 'docs/d2.md'), doc('Documento 2', 'Cambiado.')) });
  assert.deepEqual(decisions(root).map((e) => e.payload.path), ['docs/d1.md', 'docs/d3.md', 'docs/d4.md']);
  assert.ok(r.lines.some((l) => /docs\/d2\.md cambió mientras lo veías/.test(l)));
  const sha256 = reviewState(root).find((d) => d.path === 'docs/d2.md').sha256;
  assert.throws(() => decideReview(root, 'docs/d2.md', { decision: 'approve', sha256: 'a'.repeat(64) }), (x) => x.code === 'E_REVIEW_DECISION');
  assert.ok(sha256);
});

test('a single document is asked as before', async () => {
  const root = project(['ORD-0001']);
  request(root, 'docs/solo.md', 'ORD-0001', doc('Solo'));
  const r = await firmar(root, ['aprobar']);
  assert.deepEqual(r.asked, ['Escribe APROBAR para aprobar Solo (ORD-0001), COMENTAR y tu nota para devolver ORD-0001 a trabajo, RECHAZAR para rechazarlo, o ABRIR para verlo (Enter = decidir después): ']);
  assert.equal(decisions(root).length, 1);
});

test('a document of a closed order changed by an open one carries the open one on screen and in the log', async () => {
  const root = project(['ORD-0001', 'ORD-0002']);
  const finish = (id) => {
    mkdirSync(join(root, '.analucia', 'evidence', id), { recursive: true });
    writeFileSync(join(root, '.analucia', 'evidence', id, 'report.md'), '# r\n\n## Evidencia\n\nx\n\nOUTCOME: done\n');
    assert.equal(aos(root, ['run', 'finish', id, '--outcome', 'done', '--evidence', `.analucia/evidence/${id}/report.md`]).status, 0);
  };
  assert.equal(aos(root, ['run', 'start', 'ORD-0001']).status, 0);
  request(root, 'docs/sitio.md', 'ORD-0001', doc('Sitio'));
  finish('ORD-0001');
  verify(root, 'ORD-0001');
  await close(root, ['ORD-0001'], { isTTY: true, ask: async () => 'CLOSE' });
  assert.equal(aos(root, ['run', 'start', 'ORD-0002']).status, 0);
  request(root, 'docs/sitio.md', 'ORD-0001', doc('Sitio', 'Cambiado por la orden dos.'));
  finish('ORD-0002');
  assert.deepEqual(waitingFor(root, readLog(root).events).owner.filter((w) => w.act === 'review').map((w) => w.id), ['ORD-0002']);
  const r = await firmar(root, ['aprobar'], { id: 'ORD-0002' });
  assert.ok(r.lines.includes('Documento: Sitio (orden ORD-0002)'), r.lines.join('\n'));
  assert.match(r.asked[0], /\(ORD-0002\)/);
  assert.equal(r.lines.some((l) => /ORD-0001/.test(l)), false);
  const [e] = decisions(root);
  assert.equal(e.subject, 'ORD-0002');
  assert.equal(e.payload.order, 'ORD-0002');
  assert.equal(r.made[0].order, 'ORD-0002');
  assert.equal(reviewState(root)[0].status, 'approve');
});
