// ORD-0052 part 1 (OBS-258): one session per run. A run with a live session is not taken, one card is proposed per run, and a
// second session that starts is told first.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runStart, runTake } from '../lib/lifecycle.mjs';
import { sessionStart } from '../lib/guards.mjs';
import { hashLF } from '../lib/lock.mjs';
import { appendEvent, logPath, readLog } from '../lib/log.mjs';
import { LIVE_MINUTES, sessionLive } from '../lib/run-session.mjs';

const AOS = fileURLToPath(new URL('../bin/aos.mjs', import.meta.url));
const cliEnv = { ...process.env };
delete cliEnv.CLAUDE_PROJECT_DIR;
delete cliEnv.CLAUDE_CODE_SESSION_ID;
const aosIn = (dir, args) => spawnSync(process.execPath, [AOS, ...args, '--root', dir], { encoding: 'utf8', input: '', env: cliEnv });

const S1 = 'session-one';
const S2 = 'session-two';
const agent = (session) => ({ tool: 'claude-code', session });
const minutes = (n) => new Date(Date.now() + n * 60000);
const LINE = /^ORD-0001 corrida 1 ya tiene sesión \(session-one\): sigue en esa, no en esta$/;

// A project with ORD-0001 queued.
function project() {
  const dir = mkdtempSync(join(tmpdir(), 'aos-one-'));
  const a = join(dir, '.analucia');
  for (const d of ['orders', 'verify', 'evidence']) mkdirSync(join(a, d), { recursive: true });
  writeFileSync(join(a, 'project.json'), `${JSON.stringify({ wip_limit: 2, locale: 'es' })}\n`);
  writeFileSync(logPath(dir), '');
  const id = 'ORD-0001';
  writeFileSync(join(a, 'orders', `${id}.md`), ['---', `id: ${id}`, 'title: T', 'kind: fix', 'created: 2026-11-14', 'budget_max_minutes: 30', 'budget_max_attempts: 9', '---', '', '## Acceptance criteria', '', '- [ ] x', ''].join('\n'));
  writeFileSync(join(a, 'verify', `${id}.json`), JSON.stringify({ order: id, checks: [{ name: 'c', run: 'exit 0', expect_exit: 0 }] }));
  const files = {};
  for (const rel of [`.analucia/orders/${id}.md`, `.analucia/verify/${id}.json`]) files[rel] = hashLF(readFileSync(join(dir, rel)));
  writeFileSync(join(a, 'director.lock'), JSON.stringify({ files }));
  appendEvent(dir, { type: 'record.created', actor: 'director', subject: id });
  appendEvent(dir, { type: 'order.state_changed', actor: 'director', subject: id, payload: { from: 'draft', to: 'ready' } });
  appendEvent(dir, { type: 'order.state_changed', actor: 'director', subject: id, payload: { from: 'ready', to: 'queued' } });
  return { dir, id };
}
const sessionEvent = (dir, type, session, now = new Date()) => appendEvent(dir, { type, actor: 'system', subject: null, agent: agent(session), payload: { session, order: null, provider: 'claude-code' } }, { now });
// ORD-0001 queued and its run started by S1, which started its session.
function running() {
  const p = project();
  sessionEvent(p.dir, 'session.start', S1);
  runStart(p.dir, p.id, { agent: agent(S1) });
  return p;
}

test('part 1 item 1: a run whose session is live is not taken, and the message names that session in one line', () => {
  const { dir, id } = running();
  assert.throws(() => runTake(dir, id, { agent: agent(S2) }), (x) => x.code === 'E_RUN_HAS_SESSION' && LINE.test(x.message), 'refused');
  const cli = aosIn(dir, ['run', 'take', id, '--agent', JSON.stringify(agent(S2))]);
  assert.equal(cli.status, 1);
  assert.match(cli.stderr, /E_RUN_HAS_SESSION ORD-0001 corrida 1 ya tiene sesión \(session-one\): sigue en esa, no en esta/);
  assert.equal(readLog(dir).events.filter((e) => e.payload?.operation === 'run.take').length, 0, 'nothing was recorded');
  // the session that holds the run is never refused its own run
  assert.equal(runTake(dir, id, { agent: agent(S1) }).taken, false);
});

test('part 1 item 1: the take works after the session ended', () => {
  const { dir, id } = running();
  sessionEvent(dir, 'session.end', S1);
  assert.equal(sessionLive(readLog(dir).events, S1), false);
  const r = runTake(dir, id, { agent: agent(S2) });
  assert.equal(r.taken, true);
  assert.equal(r.from, S1);
});

test(`part 1 item 1: the take works after ${LIVE_MINUTES} minutes without an event, and is refused before`, () => {
  const { dir, id } = running();
  assert.throws(() => runTake(dir, id, { agent: agent(S2), now: minutes(LIVE_MINUTES - 2) }), (x) => x.code === 'E_RUN_HAS_SESSION', '28 minutes: still live');
  assert.equal(runTake(dir, id, { agent: agent(S2), now: minutes(LIVE_MINUTES + 2) }).taken, true, '32 minutes: free');
});

test('part 1 item 1: a session that started again after its end is live again', () => {
  const { dir } = running();
  sessionEvent(dir, 'session.end', S1);
  sessionEvent(dir, 'session.start', S1);
  assert.equal(sessionLive(readLog(dir).events, S1), true);
});

test('part 1 item 1: `aos run start` on an order whose run is open answers the same line', () => {
  const { dir, id } = running();
  const cli = aosIn(dir, ['run', 'start', id, '--agent', JSON.stringify(agent(S2))]);
  assert.equal(cli.status, 1);
  assert.match(cli.stderr, /E_RUN_HAS_SESSION ORD-0001 corrida 1 ya tiene sesión \(session-one\): sigue en esa, no en esta/);
  assert.equal(readLog(dir).events.filter((e) => e.type === 'run.started').length, 1, 'no second run');
});

test('part 1 item 2: one card per run: the second brief is replaced by one line; --again gives it once more and records the withdrawal', () => {
  const { dir } = project();
  const first = aosIn(dir, ['dispatch', '--brief', '--agent', JSON.stringify(agent('director-session'))]);
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, /^name: ORD-0001 run 1\n/);
  const proposed = () => readLog(dir).events.filter((e) => e.type === 'operation.logged' && e.payload?.operation === 'run.proposed');
  assert.equal(proposed().length, 1);
  assert.deepEqual({ order: proposed()[0].payload.order, run: proposed()[0].payload.run, session: proposed()[0].payload.session }, { order: 'ORD-0001', run: 1, session: 'director-session' });
  // a second call, from any session: one line, exit 0, nothing recorded
  const second = aosIn(dir, ['dispatch', '--brief', '--agent', JSON.stringify(agent('another-session'))]);
  assert.equal(second.status, 0);
  assert.match(second.stdout, /^ya hay una tarjeta para ORD-0001 corrida 1, propuesta a las \d\d:\d\d: no abras otra\n$/);
  assert.doesNotMatch(second.stdout, /name:/);
  assert.equal(proposed().length, 1);
  // --again: the brief once more, the director is told to withdraw the earlier card, and the withdrawal is recorded
  const again = aosIn(dir, ['dispatch', '--brief', '--again']);
  assert.equal(again.status, 0);
  assert.match(again.stdout, /^la tarjeta anterior de ORD-0001 corrida 1 .*retira antes/);
  assert.match(again.stdout, /\nname: ORD-0001 run 1\n/);
  assert.equal(proposed().length, 2);
  assert.equal(proposed()[1].payload.again, true);
  assert.ok(proposed()[1].payload.withdrew);
  // and the next plain call is the line again
  assert.match(aosIn(dir, ['dispatch', '--brief']).stdout, /^ya hay una tarjeta para ORD-0001 corrida 1/);
});

test('part 1 item 2: once the run is started, no brief is printed for it while its session is live', () => {
  const { dir, id } = project();
  assert.match(aosIn(dir, ['dispatch', '--brief']).stdout, /^name: ORD-0001 run 1/);
  sessionEvent(dir, 'session.start', S1);
  runStart(dir, id, { agent: agent(S1) });
  const open = aosIn(dir, ['dispatch', '--brief']);
  assert.equal(open.status, 0);
  assert.doesNotMatch(open.stdout, /^name:/m);
});

test('part 1 item 3: a session that starts where the open run has a live session reads, as its first line, that the run has one', () => {
  const { dir } = running();
  const out = sessionStart(dir, { session_id: S2 });
  assert.equal(out.split('\n')[0], 'ORD-0001 corrida 1 ya tiene sesión: sigue en esa, no en esta');
  // the session that holds the run is not told
  assert.doesNotMatch(sessionStart(dir, { session_id: S1 }).split('\n')[0], /ya tiene sesión/);
  // once that session ended, nobody is told
  sessionEvent(dir, 'session.end', S1);
  assert.doesNotMatch(sessionStart(dir, { session_id: 'session-three' }).split('\n')[0], /ya tiene sesión/);
});
