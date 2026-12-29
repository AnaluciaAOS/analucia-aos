// ORD-0071 part 3 (OBS-283): `aos check suite` run in the background says its own end, so `run finish` in the same session is
// accepted once it ended. A task still running keeps the refusal; an ended suite never releases another task. The tests run
// the real hook, suite and finish commands.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { openBackground, suiteOrderOf } from '../lib/background.mjs';
import { hashLF } from '../lib/lock.mjs';
import { appendEvent, logPath, readLog } from '../lib/log.mjs';

const AOS = fileURLToPath(new URL('../bin/aos.mjs', import.meta.url));
const SESSION = 'the-executor';
const env = { ...process.env, CLAUDE_CODE_SESSION_ID: SESSION };
delete env.CLAUDE_PROJECT_DIR;
const aos = (root, args, input = '') => spawnSync(process.execPath, [AOS, ...args, '--root', root], { cwd: root, encoding: 'utf8', input, env });
const ID = 'ORD-0001';
const SUITE_COMMAND = `node "${AOS.replaceAll('\\', '/')}" check suite ${ID}`;

// A suite that writes "started" and, when `waits`, does not end until the file "release" exists.
const SUITE = (waits) => `const fs = require('node:fs');
fs.writeFileSync('started', '');
const end = () => console.log('TAP version 13\\nok 1 - good\\n# tests 1\\n# pass 1\\n# fail 0\\n# cancelled 0\\n# skipped 0');
${waits ? "const t = setInterval(() => { if (fs.existsSync('release')) { clearInterval(t); end(); } }, 50);" : 'end();'}
`;

function project({ waits = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'aos-bgsuite-'));
  const a = join(root, '.analucia');
  for (const d of ['orders', 'verify', 'evidence']) mkdirSync(join(a, d), { recursive: true });
  writeFileSync(join(root, 'suite.cjs'), SUITE(false)); // `run start` takes its baseline with a suite that ends at once
  writeFileSync(join(a, 'project.json'), `${JSON.stringify({ wip_limit: 1, locale: 'en', tests: { command: 'node suite.cjs', report: 'tap' } })}\n`);
  writeFileSync(logPath(root), '');
  writeFileSync(join(a, 'orders', `${ID}.md`), ['---', `id: ${ID}`, 'title: T', 'kind: fix', 'created: 2026-10-23', 'budget_max_minutes: 30', 'budget_max_attempts: 3', '---', '', '## Acceptance criteria', '', '- [ ] x', ''].join('\n'));
  writeFileSync(join(a, 'verify', `${ID}.json`), JSON.stringify({ order: ID, checks: [{ name: 'the check', run: 'exit 0', expect_exit: 0 }] }));
  const files = Object.fromEntries([`.analucia/orders/${ID}.md`, `.analucia/verify/${ID}.json`].map((rel) => [rel, hashLF(readFileSync(join(root, rel)))]));
  writeFileSync(join(a, 'director.lock'), JSON.stringify({ files }));
  appendEvent(root, { type: 'record.created', actor: 'director', subject: ID });
  appendEvent(root, { type: 'order.state_changed', actor: 'director', subject: ID, payload: { from: 'draft', to: 'ready' } });
  appendEvent(root, { type: 'order.state_changed', actor: 'director', subject: ID, payload: { from: 'ready', to: 'queued' } });
  const started = aos(root, ['run', 'start', ID]);
  assert.equal(started.status, 0, started.stderr);
  writeFileSync(join(root, 'suite.cjs'), SUITE(waits));
  rmSync(join(root, 'started'), { force: true });
  mkdirSync(join(a, 'evidence', ID), { recursive: true });
  writeFileSync(join(a, 'evidence', ID, 'report.md'), '# report\n\n## Evidencia\n\n1. total 1 of 1.\n\nWork: not complete\nOUTCOME: failed\n');
  return root;
}
// What the PreToolUse hook is told before a tool call.
const hook = (root, tool_name, tool_input) => {
  const r = aos(root, ['hook', 'pre-tool-use'], JSON.stringify({ session_id: SESSION, tool_name, tool_input, cwd: root }));
  assert.equal(r.status, 0, r.stderr);
};
const background = (root, command) => hook(root, 'Bash', { command, run_in_background: true });
const finish = (root) => aos(root, ['run', 'finish', ID, '--outcome', 'failed', '--evidence', `.analucia/evidence/${ID}/report.md`]);
const open = (root) => openBackground(readLog(root).events, SESSION).map((t) => t.suite ?? t.kind);
const suite = (root) => aos(root, ['check', 'suite', ID]);
const until = async (test_) => {
  for (let i = 0; i < 600 && !test_(); i++) await new Promise((r) => setTimeout(r, 50));
  assert.ok(test_(), 'it never happened');
};

test('only a command that is the suite call and nothing else is marked', () => {
  for (const c of [SUITE_COMMAND, `cd "C:/a b" && ${SUITE_COMMAND}`, `${SUITE_COMMAND} > out.txt 2>&1`, 'aos check suite ORD-0001', 'node "C:/Users/x/.claude/plugins/cache/m/analucia/aos.cjs" check suite ORD-0001']) assert.equal(suiteOrderOf(c), ID, c);
  for (const c of [`${SUITE_COMMAND}; sleep 600`, `${SUITE_COMMAND} && npm start`, `${SUITE_COMMAND} | tee x`, `${SUITE_COMMAND} &`, `${SUITE_COMMAND}\nsleep 600`, `echo ${SUITE_COMMAND}`, 'npm test', 'aos check pushed ORD-0001']) assert.equal(suiteOrderOf(c), null, c);
});

test('ended suite: run finish is accepted in the same session', () => {
  const root = project();
  background(root, SUITE_COMMAND);
  assert.deepEqual(open(root), [ID]);
  assert.equal(suite(root).status, 0);
  assert.deepEqual(open(root), []);
  const r = finish(root);
  assert.equal(r.status, 0, r.stderr);
});

test('running suite: run finish is refused until it ends', async () => {
  const root = project({ waits: true });
  background(root, SUITE_COMMAND);
  const child = spawn(process.execPath, [AOS, 'check', 'suite', ID, '--root', root], { cwd: root, env, stdio: 'ignore' });
  const ended = new Promise((r) => child.on('exit', r));
  try {
    await until(() => existsSync(join(root, 'started')));
    const r = finish(root);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /E_RUN_BACKGROUND/);
  } finally {
    writeFileSync(join(root, 'release'), '');
    await ended;
  }
  const r = finish(root);
  assert.equal(r.status, 0, r.stderr);
});

test('ended suite plus a running command: refused, and a TaskStop after the ended suite does not release the command', () => {
  const root = project();
  background(root, SUITE_COMMAND);
  background(root, 'npm run dev');
  assert.equal(suite(root).status, 0);
  assert.deepEqual(open(root), ['command']);
  assert.match(finish(root).stderr, /E_RUN_BACKGROUND/);
  hook(root, 'TaskStop', { task_id: 'the-suite' }); // the one TaskStop the brief asks for after the suite
  assert.deepEqual(open(root), ['command']);
  assert.match(finish(root).stderr, /E_RUN_BACKGROUND/);
  hook(root, 'TaskStop', { task_id: 'the-command' });
  const r = finish(root);
  assert.equal(r.status, 0, r.stderr);
});

test('a suite call in the foreground releases no background command, and one that is not marked stays open', () => {
  const root = project();
  background(root, `${SUITE_COMMAND}; sleep 600`);
  assert.equal(suite(root).status, 0);
  assert.deepEqual(open(root), ['command']);
  assert.match(finish(root).stderr, /E_RUN_BACKGROUND/);
});

test('one call that ends never releases the task of another call that is still running', () => {
  const at = (operation, extra) => ({ type: 'operation.logged', ts: 't', payload: { operation, session: SESSION, ...extra } });
  const opened = at('background.open', { kind: 'command', suite: ID });
  const call = (operation, run) => at(`background.suite_${operation}`, { order: ID, run });
  const left = (events) => openBackground(events, SESSION).length;
  assert.equal(left([opened, call('begin', 'a'), call('begin', 'b'), call('end', 'b')]), 1, 'a still runs');
  assert.equal(left([opened, call('begin', 'a'), call('begin', 'b'), call('end', 'b'), call('end', 'a')]), 0);
  assert.equal(left([opened, call('begin', 'a'), opened, call('begin', 'b'), call('end', 'a')]), 2, 'b still runs');
  assert.equal(left([call('begin', 'a'), opened, call('end', 'a')]), 1, 'a call begun before the task is not its call');
});
