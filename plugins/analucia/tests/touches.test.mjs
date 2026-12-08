// ORD-0052 part 3 (OBS-248): the owner's real touches per order, by kind: { total, ask, sign, run_clicks, corrections,
// typed, other }; ESTADO and `aos status --metric` show the same figure, from the same function.
// ORD-0069 part 1 (OBS-227): a message the owner types in the session of an open run is a touch of that order.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { touchOrdersOf, touchesOf } from '../lib/measures.mjs';
import { appendEvent, logPath, readLog } from '../lib/log.mjs';

const AOS = fileURLToPath(new URL('../bin/aos.mjs', import.meta.url));
const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
delete env.CLAUDE_PROJECT_DIR;
const aos = (root, args) => spawnSync(process.execPath, [AOS, ...args, '--root', root], { encoding: 'utf8', input: '', env });

const at = (min) => new Date(Date.UTC(2026, 10, 20, 15, 0, 0) + min * 60000).toISOString();
const stamp = (rows) => rows.map(([type, actor, subject, min, payload = {}], i) => ({ id: `E${i}`, ts: at(min), type, actor, subject, payload }));
const KINDS = ['ask', 'sign', 'run_clicks', 'corrections', 'typed', 'other'];
const sum = (t) => KINDS.reduce((n, k) => n + t[k], 0);

test('an order with one run: the two moments of the owner plus one click is 3', () => {
  const events = stamp([
    ['decision.recorded', 'owner', 'ORD-0001', 0, { text: 'x', orders: ['ORD-0001'] }],
    ['operation.logged', 'owner', null, 0, { operation: 'drafts_placed' }], // the same command: one moment
    ['run.started', 'executor', 'ORD-0001', 5, { run: 1 }],
    ['run.finished', 'executor', 'ORD-0001', 20, { run: 1, outcome: 'done' }],
    ['order.state_changed', 'owner', 'ORD-0001', 90, { to: 'closed' }],
    ['operation.logged', 'owner', null, 120, { operation: 'later' }], // after the signature: not counted
  ]);
  assert.deepEqual(touchesOf(events, 'ORD-0001'), { total: 3, ask: 0, sign: 2, run_clicks: 1, corrections: 0, typed: 0, other: 0 });
  assert.equal(touchesOf(events, 'ORD-0002'), null, 'no decision, no measure');
});

test('an order with three runs and an amendment after a failed run: three clicks, one correction; an amendment after parts_cap is no correction', () => {
  const events = stamp([
    ['decision.recorded', 'owner', 'ORD-0001', 0, { text: 'x', orders: ['ORD-0001'] }],
    ['ask.resolved', 'owner', 'ASK-0001', 1],
    ['run.started', 'executor', 'ORD-0001', 5, { run: 1 }],
    ['run.finished', 'executor', 'ORD-0001', 10, { run: 1, outcome: 'parts_cap' }],
    ['record.amended', 'director', 'ORD-0001', 11, { amendment: 'AMD-0001' }], // after parts_cap: planned, not a correction
    ['run.started', 'executor', 'ORD-0001', 15, { run: 2 }],
    ['run.finished', 'executor', 'ORD-0001', 20, { run: 2, outcome: 'failed' }],
    ['record.amended', 'director', 'ORD-0001', 21, { amendment: 'AMD-0002' }], // after a failed run: a correction
    ['run.started', 'executor', 'ORD-0001', 25, { run: 3 }],
    ['run.finished', 'executor', 'ORD-0001', 30, { run: 3, outcome: 'done' }],
    ['review.decision', 'owner', 'ORD-0001', 40],
    ['owner.signed', 'owner', null, 50, { orders: ['ORD-0001'] }],
    ['order.state_changed', 'owner', 'ORD-0001', 50, { to: 'closed' }],
  ]);
  const t = touchesOf(events, 'ORD-0001');
  assert.deepEqual(t, { total: 8, ask: 2, sign: 1, run_clicks: 3, corrections: 1, typed: 0, other: 1 });
  assert.equal(t.run_clicks, 3);
  assert.equal(t.corrections, 1);
  assert.equal(t.ask, 2, 'the decision and the ask he answered');
  assert.equal(t.sign, 1, 'the signature and the close are one command');
  assert.equal(t.other, 1, 'a review word');
});

test('the kinds add up to the total, for every shape of log', () => {
  const logs = [
    [['decision.recorded', 'owner', 'ORD-0001', 0, { orders: ['ORD-0001'] }]],
    [['decision.recorded', 'director', 'ORD-0001', 0, { orders: ['ORD-0001'] }], ['run.started', 'executor', 'ORD-0001', 1], ['run.finished', 'executor', 'ORD-0001', 2, { outcome: 'blocked' }], ['record.amended', 'director', 'ORD-0001', 3, { amendment: 'AMD-0001' }], ['operation.logged', 'owner', null, 4, { operation: 'launcher.use' }]],
    [['decision.recorded', 'owner', 'ORD-0001', 0, { orders: ['ORD-0001'] }], ['run.started', 'executor', 'ORD-0001', 1], ['order.state_changed', 'owner', 'ORD-0001', 9, { to: 'closed' }]],
  ];
  for (const rows of logs) {
    const t = touchesOf(stamp(rows), 'ORD-0001');
    assert.equal(t.total, sum(t), JSON.stringify(t));
  }
  // The launcher moment the log records is a touch of the kind "other".
  assert.equal(touchesOf(stamp(logs[1]), 'ORD-0001').other, 1);
  assert.equal(touchesOf(stamp(logs[1]), 'ORD-0001').corrections, 1, 'after a blocked run');
});

test('ESTADO and aos status --metric give the same figure; ESTADO lists the open orders and the last three closed', () => {
  const root = mkdtempSync(join(tmpdir(), 'aos-touches-'));
  const a = join(root, '.analucia');
  for (const d of ['orders', 'verify', 'evidence']) mkdirSync(join(a, d), { recursive: true });
  writeFileSync(join(a, 'project.json'), `${JSON.stringify({ wip_limit: 1, locale: 'es', project_code: 'DEMO' })}\n`);
  writeFileSync(logPath(root), '');
  const mk = (id) => writeFileSync(join(a, 'orders', `${id}.md`), ['---', `id: ${id}`, 'title: T', 'kind: fix', 'created: 2026-11-14', 'budget_max_minutes: 30', 'budget_max_attempts: 2', 'risk: low', 'cost_effect: none', '---', '', '## Part 1 — A', ''].join('\n'));
  for (const id of ['DEMO-0001', 'DEMO-0002']) {
    mk(id);
    appendEvent(root, { type: 'decision.recorded', actor: 'owner', subject: id, payload: { text: 'ok', orders: [id] } });
    appendEvent(root, { type: 'record.created', actor: 'director', subject: id });
    appendEvent(root, { type: 'order.state_changed', actor: 'director', subject: id, payload: { from: 'draft', to: 'ready' } });
    appendEvent(root, { type: 'order.state_changed', actor: 'director', subject: id, payload: { from: 'ready', to: 'queued' } });
    appendEvent(root, { type: 'run.started', actor: 'executor', subject: id, payload: { run: 1, budget: { max_minutes: 30, max_attempts: 2 } } });
    if (id === 'DEMO-0001') appendEvent(root, { type: 'run.finished', actor: 'executor', subject: id, payload: { run: 1, outcome: 'done' } });
  }
  const metric = aos(root, ['status', '--metric']);
  assert.equal(metric.status, 0, metric.stderr);
  const estado = aos(root, ['status', '--owner']);
  assert.equal(estado.status, 0, estado.stderr);
  for (const id of ['DEMO-0001', 'DEMO-0002']) {
    const line = new RegExp(`^\\s*${id}: (\\d+) toques \\(meta 2\\): pedir (\\d+), firmar (\\d+), clics de corrida (\\d+), correcciones (\\d+), mensajes escritos (\\d+)$`, 'm');
    const fromMetric = metric.stdout.match(line);
    const fromEstado = estado.stdout.match(line);
    assert.ok(fromMetric, metric.stdout);
    assert.ok(fromEstado, estado.stdout);
    assert.deepEqual(fromMetric.slice(1), fromEstado.slice(1), 'the same figure, by the same function');
    assert.equal(fromEstado[4], '1', 'one run, one click');
  }
});

// The real prompt hook, on a project whose order DEMO-0001 has a run held by the session "holder".
function projectWithRun() {
  const root = mkdtempSync(join(tmpdir(), 'aos-typed-'));
  const a = join(root, '.analucia');
  for (const d of ['orders', 'verify', 'evidence']) mkdirSync(join(a, d), { recursive: true });
  writeFileSync(join(a, 'project.json'), `${JSON.stringify({ wip_limit: 1, locale: 'es', project_code: 'DEMO' })}\n`);
  writeFileSync(logPath(root), '');
  appendEvent(root, { type: 'decision.recorded', actor: 'owner', subject: 'DEMO-0001', payload: { text: 'ok', orders: ['DEMO-0001'] } });
  appendEvent(root, { type: 'run.started', actor: 'executor', subject: 'DEMO-0001', agent: { session: 'holder' }, payload: { run: 1 } });
  return root;
}
const prompt = (root, session, text) => {
  const r = spawnSync(process.execPath, [AOS, 'hook', 'user-prompt', '--root', root], { encoding: 'utf8', env, input: JSON.stringify({ session_id: session, prompt: text, hook_event_name: 'UserPromptSubmit' }) });
  assert.equal(r.status, 0, r.stderr);
};
const touches = (root) => touchesOf(readLog(root).events, 'DEMO-0001');

test('a message the owner types in the session of an open run counts once, and its text is not in the log', () => {
  const root = projectWithRun();
  const before = touches(root);
  prompt(root, 'holder', 'una frase que no debe quedar guardada');
  assert.deepEqual({ typed: touches(root).typed, total: touches(root).total }, { typed: 1, total: before.total + 1 });
  const recorded = readLog(root).events.filter((e) => e.payload?.operation === 'owner.typed');
  assert.deepEqual(recorded.map((e) => [e.type, e.actor, e.subject, e.payload]), [['operation.logged', 'owner', 'DEMO-0001', { operation: 'owner.typed', session: 'holder' }]]);
  assert.ok(!readFileSync(logPath(root), 'utf8').includes('no debe quedar'));
  prompt(root, 'holder', 'mira esto:\n<pasted_content id="1">error</pasted_content id="1">');
  prompt(root, 'holder', '<pasted_content id="2">solo un pegado suyo</pasted_content id="2">');
  assert.equal(touches(root).typed, 3);
});

test('not counted: the card, a session with no run, what the application sends, and a word already recorded', () => {
  const root = projectWithRun();
  const excluded = {
    'the card: the first prompt arrives before the session holds the run': ['card-session', 'You are the executor of this project. Work only on DEMO-0001.'],
    'a task notification': ['holder', '<task-notification>\n<task-id>a</task-id>\n</task-notification>'],
    'two tagged blocks': ['holder', '<system-reminder>x</system-reminder>\n<ci-monitor-event pr="1">y</ci-monitor-event>'],
    'a system notification': ['holder', '[SYSTEM NOTIFICATION - NOT USER INPUT] a task ended'],
    'a word of the owner': ['holder', 'avanza'],
  };
  for (const [name, [session, text]] of Object.entries(excluded)) {
    prompt(root, session, text);
    assert.equal(touches(root).typed, 0, name);
  }
  appendEvent(root, { type: 'operation.logged', actor: 'system', subject: 'DEMO-0001', payload: { operation: 'run.handoff' } });
  prompt(root, 'holder', 'sigue');
  assert.equal(touches(root).typed, 0, 'a run handed off is held by no session');
});

test('touchOrdersOf: each open order and the last three closed ones', () => {
  const rows = [];
  const orders = {};
  let m = 0;
  for (const n of [1, 2, 3, 4, 5]) {
    const id = `ORD-000${n}`;
    rows.push(['decision.recorded', 'owner', id, m++, { orders: [id] }]);
    if (n <= 4) {
      rows.push(['order.state_changed', 'owner', id, m++, { to: 'closed' }]);
      orders[id] = { state: 'closed' };
    } else orders[id] = { state: 'queued' };
  }
  assert.deepEqual(touchOrdersOf(stamp(rows), orders), ['ORD-0002', 'ORD-0003', 'ORD-0004', 'ORD-0005']);
});
