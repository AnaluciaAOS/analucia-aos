// ORD-0081: a run closes when its tasks are over. (2) a command the hook refuses is never recorded as a background task, so
// `run finish` is not refused with E_RUN_BACKGROUND for a task that never ran; (3) one TaskStop closes the record of a task that
// ended by itself, and a task still alive keeps blocking; (4) `drafts --try` cut at its time limit leaves no process of the
// process tree; (5) `dispatch` goes on when the verification of one order fails; (6) FIRMAR says whether the suite was reused
// ("suite: reused from <run>") or ran now. Each test calls the function or the command the product uses.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { openBackground } from '../lib/background.mjs';
import { dispatch } from '../lib/dispatch.mjs';
import { tryDraft } from '../lib/drafts-try.mjs';
import { hashLF } from '../lib/lock.mjs';
import { appendEvent, logPath, readLog } from '../lib/log.mjs';
import { sign } from '../lib/sign.mjs';
import { replay } from '../lib/state.mjs';

const AOS = fileURLToPath(new URL('../bin/aos.mjs', import.meta.url));
const SESSION = 'the-executor';
const baseEnv = () => { const e = { ...process.env, GIT_TERMINAL_PROMPT: '0' }; delete e.CLAUDE_PROJECT_DIR; delete e.CLAUDE_CODE_SESSION_ID; return e; };
const aos = (root, args, { session = null, input = '' } = {}) => spawnSync(process.execPath, [AOS, ...args, '--root', root], {
  cwd: root, encoding: 'utf8', input, env: { ...baseEnv(), ...(session ? { CLAUDE_CODE_SESSION_ID: session } : {}) },
});
const git = (root, ...args) => spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' });
const fwd = (p) => p.replaceAll('\\', '/');
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (x) { return x.code === 'EPERM'; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const order = (id, extra = []) => ['---', `id: ${id}`, `title: Title of ${id}`, 'kind: fix', 'created: 2026-12-19', 'budget_max_minutes: 30', 'budget_max_attempts: 3', 'risk: low', 'cost_effect: none', ...extra, '---', '', '## Acceptance criteria', '', '- [ ] x', ''].join('\n');
const verifyFile = (id, run) => `${JSON.stringify({ order: id, checks: [{ name: 'the check', run, expect_exit: 0 }] }, null, 2)}\n`;

// A project with one order queued; the lock of its files is the director's.
function project(ids, { run = 'exit 0', tests = null, locale = 'en', extra = {} } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'aos-execblocks-'));
  const a = join(root, '.analucia');
  for (const d of ['orders', 'verify', 'evidence', 'drafts']) mkdirSync(join(a, d), { recursive: true });
  writeFileSync(join(a, 'project.json'), `${JSON.stringify({ wip_limit: 1, locale, project_code: 'DEMO', ...(tests ? { tests } : {}), ...extra })}\n`);
  writeFileSync(logPath(root), '');
  const files = {};
  for (const id of ids) {
    writeFileSync(join(a, 'orders', `${id}.md`), order(id));
    writeFileSync(join(a, 'verify', `${id}.json`), verifyFile(id, typeof run === 'function' ? run(id) : run));
    for (const rel of [`.analucia/orders/${id}.md`, `.analucia/verify/${id}.json`]) files[rel] = hashLF(readFileSync(join(root, rel)));
    appendEvent(root, { type: 'record.created', actor: 'director', subject: id });
    appendEvent(root, { type: 'order.state_changed', actor: 'director', subject: id, payload: { from: 'draft', to: 'ready' } });
    appendEvent(root, { type: 'order.state_changed', actor: 'director', subject: id, payload: { from: 'ready', to: 'queued' } });
  }
  writeFileSync(join(a, 'director.lock'), JSON.stringify({ files }));
  return root;
}
const report = (root, id, outcome) => {
  mkdirSync(join(root, '.analucia', 'evidence', id), { recursive: true });
  writeFileSync(join(root, '.analucia', 'evidence', id, 'report.md'), `# report\n\n## Evidencia\n\n1. total 1 of 1.\n\nWork: complete\nOUTCOME: ${outcome}\n`);
  return `.analucia/evidence/${id}/report.md`;
};
const start = (root, id, session = null) => { const r = aos(root, ['run', 'start', id], { session }); assert.equal(r.status, 0, r.stderr); };
const finish = (root, id, session = null, outcome = 'done') => aos(root, ['run', 'finish', id, '--outcome', outcome, '--evidence', report(root, id, outcome)], { session });
const stateOf = (root, id) => replay(readLog(root).events).orders[id]?.state;

// ---------- part 2 and 3: the background record ----------
const ID = 'DEMO-0001';
const hook = (root, tool_name, tool_input) => aos(root, ['hook', 'pre-tool-use'], { input: JSON.stringify({ session_id: SESSION, tool_name, tool_input, cwd: root }), session: SESSION });
const openTasks = (root) => openBackground(readLog(root).events, SESSION).map((t) => t.kind);
const asExecutor = () => { const root = project([ID]); start(root, ID, SESSION); return root; };

test('a refused background command leaves no open task, and run finish passes (no E_RUN_BACKGROUND)', () => {
  const root = asExecutor();
  // The executor lane refuses a shell command that writes a project file with a redirection, background or not.
  const refused = hook(root, 'Bash', { command: 'echo x > notes.txt', run_in_background: true });
  assert.equal(refused.status, 2, 'the hook refuses it');
  assert.match(refused.stderr, /E_EXECUTOR_LANE/);
  assert.deepEqual(openTasks(root), [], 'a refused command is never recorded as open');
  const r = finish(root, ID, SESSION);
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stderr, /E_RUN_BACKGROUND/);
});

test('a task that is alive still blocks run finish with E_RUN_BACKGROUND; one TaskStop closes the record of a task that ended by itself', () => {
  const root = asExecutor();
  const allowed = hook(root, 'Bash', { command: 'npm run dev', run_in_background: true });
  assert.equal(allowed.status, 0, allowed.stderr);
  assert.deepEqual(openTasks(root), ['command'], 'a command the hook lets through is recorded');
  const blocked = finish(root, ID, SESSION);
  assert.notEqual(blocked.status, 0);
  assert.match(blocked.stderr, /E_RUN_BACKGROUND/);
  assert.match(blocked.stderr, /1 task\(s\)/);
  // The task ended by itself; the one TaskStop is what is left to issue, and the record is closed.
  assert.equal(hook(root, 'TaskStop', { task_id: 'gone' }).status, 0);
  assert.deepEqual(openTasks(root), []);
  const r = finish(root, ID, SESSION);
  assert.equal(r.status, 0, r.stderr);
});

// ---------- part 4: the process tree of drafts --try ----------
test('drafts --try cut at its limit leaves no process: the whole process tree ends', async () => {
  const root = project([]);
  const scripts = mkdtempSync(join(tmpdir(), 'aos-tree-'));
  const pidFile = join(scripts, 'grandchild.pid');
  // The check starts a grandchild that sleeps and then sleeps itself: only the shell used to be killed on the cut.
  writeFileSync(join(scripts, 'child.cjs'), [
    "const { spawn } = require('node:child_process');",
    "const g = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 120000)'], { stdio: 'ignore' });",
    "require('node:fs').writeFileSync(process.argv[2], String(g.pid));",
    'setTimeout(() => {}, 120000);',
  ].join('\n'));
  const id = 'DEMO-0001';
  writeFileSync(join(root, '.analucia', 'drafts', `${id}.md`), order(id));
  writeFileSync(join(root, '.analucia', 'drafts', `${id}.request.md`), '- a point of the request => the draft');
  writeFileSync(join(root, '.analucia', 'drafts', `${id}.json`), verifyFile(id, `node "${fwd(join(scripts, 'child.cjs'))}" "${fwd(pidFile)}"`));
  const t0 = Date.now();
  const r = tryDraft(root, id, { timeout: 3000 });
  assert.ok(Date.now() - t0 < 20000, 'the cut is prompt');
  const row = r.results.find((x) => x.name === 'the check');
  assert.equal(row.status, 'fail');
  assert.match(row.why, /did not end in 3 seconds/);
  assert.ok(existsSync(pidFile), 'the grandchild started');
  const pid = Number(readFileSync(pidFile, 'utf8'));
  for (let i = 0; i < 50 && alive(pid); i++) await sleep(100);
  assert.equal(alive(pid), false, `process ${pid} of the tree is still alive after the cut`);
});

// ---------- part 5: dispatch goes on when one verification fails ----------
test('dispatch: a failed verification is reported at the end, the other order is still verified, and the ready draft is placed', () => {
  const root = project(['DEMO-0001', 'DEMO-0002'], { run: (id) => (id === 'DEMO-0001' ? 'exit 1' : 'exit 0') });
  start(root, 'DEMO-0001', 's1');
  assert.equal(finish(root, 'DEMO-0001', 's1').status, 0);
  start(root, 'DEMO-0002', 's2');
  assert.equal(finish(root, 'DEMO-0002', 's2').status, 0);
  // A third order, ready to place: its decision is the owner's, already recorded.
  const decision = 'Aprobado por el dueño: hacer la orden de prueba';
  const d = 'DEMO-0003';
  const table = ['', '## If this fails, do this', '', '| Check | Who | Action |', '|---|---|---|', '| the check | executor | fix it |', ''].join('\n');
  writeFileSync(join(root, '.analucia', 'drafts', `${d}.md`), order(d, [`decision: ${decision}`]) + table);
  writeFileSync(join(root, '.analucia', 'drafts', `${d}.request.md`), '- a point of the request => the draft');
  writeFileSync(join(root, '.analucia', 'drafts', `${d}.json`), verifyFile(d, 'exit 0'));
  appendEvent(root, { type: 'decision.recorded', actor: 'owner', subject: d, payload: { text: decision, source: null, orders: [d] } });
  const r = dispatch(root);
  const failed = r.did.filter((x) => x.verify_failed);
  assert.deepEqual(failed.map((x) => x.verify_failed), ['DEMO-0001'], '1 failure printed, and the order is not verified again in the same call');
  assert.deepEqual(r.did.filter((x) => x.verified).map((x) => x.verified), ['DEMO-0002'], 'the other order is still verified');
  assert.deepEqual(r.did.find((x) => x.placed)?.placed, [d], `the ready draft is placed: ${JSON.stringify(r)}`);
  assert.deepEqual(r.failed, ['DEMO-0001']);
  assert.notEqual(r.stopped, 'verify_failed');
  assert.equal(stateOf(root, 'DEMO-0002'), 'verified');
  assert.equal(stateOf(root, 'DEMO-0001'), 'delivered');
  assert.equal(stateOf(root, d), 'queued');
});

// ---------- part 6: FIRMAR says whether the suite was reused or ran now ----------
function suiteProject() {
  const run = `node "${fwd(AOS)}" check suite ${ID}`;
  const root = project([ID], { run, tests: { command: 'node suite.cjs', report: 'tap' } });
  writeFileSync(join(root, 'suite.cjs'), "console.log('TAP version 13\\nok 1 - the test\\n# tests 1\\n# pass 1\\n# fail 0\\n# cancelled 0\\n# skipped 0');\n");
  git(root, 'init', '-q');
  git(root, 'config', 'user.email', 't@example.com');
  git(root, 'config', 'user.name', 't');
  git(root, 'config', 'core.autocrlf', 'false');
  writeFileSync(join(root, '.gitignore'), '.analucia/\n');
  git(root, 'add', 'suite.cjs', '.gitignore');
  assert.equal(git(root, 'commit', '-q', '-m', 'code').status, 0);
  start(root, ID, 's1');
  const done = finish(root, ID, 's1');
  assert.equal(done.status, 0, done.stdout + done.stderr);
  assert.equal(stateOf(root, ID), 'delivered');
  return root;
}
const firmar = async (root) => {
  const lines = [];
  await assert.rejects(sign(root, { isTTY: true, push: false, ask: async () => '', out: (s) => lines.push(s) }), (x) => x.code === 'E_NOT_CONFIRMED');
  return lines;
};

test('FIRMAR prints "suite: reused from <run>" when the suite call reused a recorded result', async () => {
  const root = suiteProject();
  const first = aos(root, ['check', 'suite', ID]); // the executor's call: it records the result
  assert.equal(first.status, 0, first.stdout + first.stderr);
  await sleep(1100);
  const recorded = JSON.parse(readFileSync(join(root, '.analucia', 'evidence', ID, 'suite-last.json'), 'utf8')).recorded;
  const lines = await firmar(root);
  assert.ok(lines.includes(`suite: reused from ${recorded}`), lines.join('\n'));
  assert.ok(!lines.some((l) => /^suite: ran now/.test(l)));
});

test('FIRMAR prints "suite: ran now (<minutes> min)" when the verification ran the suite', async () => {
  const root = suiteProject();
  const lines = await firmar(root);
  assert.ok(lines.some((l) => /^suite: ran now \(\d+ min\)$/.test(l)), lines.join('\n'));
  assert.ok(!lines.some((l) => /^suite: reused/.test(l)));
});
