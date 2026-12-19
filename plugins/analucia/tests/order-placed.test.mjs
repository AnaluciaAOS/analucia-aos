// ORD-0075: the fixed marker {order_placed} (the commit that first added .analucia/orders/<ID>.md) is the computed
// starting point of a verify check. It resolves like {order_commit}, it is a fixed ref for `aos validate`, and
// `aos check trailer|paths|changed-tests` accept `--from {order_placed}` when called directly.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { hashLF } from '../lib/lock.mjs';
import { appendEvent, logPath } from '../lib/log.mjs';
import { ORDER_PLACED, isMovingRef, resolveOrderPlaced, resolveRefArg, scanMovingRefs, usesOrderPlaced } from '../lib/verify-refs.mjs';

const AOS = fileURLToPath(new URL('../bin/aos.mjs', import.meta.url));
const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
delete env.CLAUDE_PROJECT_DIR;
delete env.CLAUDE_CODE_SESSION_ID;
const git = (cwd, ...args) => spawnSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'core.autocrlf=false', ...args], { encoding: 'utf8' });
const head = (root) => git(root, 'rev-parse', 'HEAD').stdout.trim();
const aos = (root, args) => spawnSync(process.execPath, [AOS, ...args, '--root', root], { encoding: 'utf8', input: '', env });
const write = (root, rel, text) => { mkdirSync(join(root, rel, '..'), { recursive: true }); writeFileSync(join(root, rel), text); };
const order = (n) => ['---', `id: ORD-000${n}`, 'title: T', 'kind: fix', 'created: 2026-12-11', 'budget_max_minutes: 30', 'budget_max_attempts: 3', 'risk: low', 'cost_effect: none', '---', '', '## Acceptance criteria', '', '- [ ] x', ''].join('\n');
const place = (root, n) => { write(root, `.analucia/orders/ORD-000${n}.md`, order(n)); git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', `Director: ORD-000${n} placed`); return head(root); };
const work = (root, n, file, trailer = true) => {
  write(root, file, `work of ORD-000${n}\n`);
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', `ORD-000${n}: work${trailer ? `\n\nAnalucia-Order: ORD-000${n}` : ''}`);
  return head(root);
};

// Order A placed and worked (with its trailer), order B placed and worked (without its trailer on its second commit), order C placed.
function threeOrders() {
  const root = mkdtempSync(join(tmpdir(), 'aos-placed-'));
  git(root, 'init', '-q', '-b', 'main');
  write(root, '.analucia/project.json', '{"wip_limit":2,"locale":"en"}\n');
  write(root, 'src/base.js', 'export const base = 1;\n');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'base');
  const base = head(root);
  const placedA = place(root, 1);
  work(root, 1, 'src/a.js');
  const placedB = place(root, 2);
  const b1 = work(root, 2, 'src/b1.js');
  const b2 = work(root, 2, 'src/b2.js');
  const placedC = place(root, 3);
  return { root, base, placedA, placedB, placedC, b1, b2 };
}

test('{order_placed} is the commit that first added the order file, and a fixed ref', () => {
  const { root, placedA, placedB, placedC } = threeOrders();
  assert.equal(resolveOrderPlaced(root, 'ORD-0001'), placedA);
  assert.equal(resolveOrderPlaced(root, 'ORD-0002'), placedB);
  assert.equal(resolveOrderPlaced(root, 'ORD-0003'), placedC);
  assert.equal(resolveOrderPlaced(root, 'ORD-0009'), null);
  // The oldest commit that adds the file wins even when the file is deleted and added again.
  git(root, 'rm', '-q', '.analucia/orders/ORD-0001.md');
  git(root, 'commit', '-q', '-m', 'remove');
  write(root, '.analucia/orders/ORD-0001.md', order(1));
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'again');
  assert.equal(resolveOrderPlaced(root, 'ORD-0001'), placedA);
  for (const t of [ORDER_PLACED, `${ORDER_PLACED}^`, `${ORDER_PLACED}~2`, `${ORDER_PLACED}^2`]) assert.equal(isMovingRef(t), false, t);
  assert.deepEqual(scanMovingRefs('git diff --quiet {order_placed} {order_placed}~1 -- core'), []); // what `aos validate` runs on a verify file
  assert.equal(usesOrderPlaced(`git diff ${ORDER_PLACED} x`), true);
  assert.equal(resolveRefArg(root, 'ORD-0002', `${ORDER_PLACED}^`), `${placedB}^`);
  assert.throws(() => resolveRefArg(root, 'ORD-0009', ORDER_PLACED), (e) => e.code === 'E_NO_ORDER_PLACED');
});

test('aos check trailer --from {order_placed} does not count the commits of another order; an older literal SHA does', () => {
  const { root, base, placedA } = threeOrders();
  // Order 2: its own work and nothing else. The range starts at the placement of ORD-0002, after the work of ORD-0001.
  const ok = aos(root, ['check', 'trailer', 'ORD-0002', '--from', ORDER_PLACED]);
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.match(ok.stdout, /trailer: ok \(2 commit\(s\); 2 change code/);
  // The literal SHA of the base counts the commit of ORD-0001 too: it carries the trailer of ORD-0001, not of ORD-0002.
  for (const sha of [base, placedA]) {
    const old = aos(root, ['check', 'trailer', 'ORD-0002', '--from', sha]);
    assert.notEqual(old.status, 0);
    assert.match(old.stdout + old.stderr, /carries the trailer of ORD-0001, not of ORD-0002/);
  }
  // A literal SHA keeps working.
  const lit = aos(root, ['check', 'trailer', 'ORD-0002', '--from', git(root, 'rev-parse', `${ORDER_PLACED.replace(ORDER_PLACED, 'HEAD')}~3`).stdout.trim()]);
  assert.equal(lit.status, 0, lit.stdout + lit.stderr);
});

test('aos check paths and changed-tests accept --from {order_placed}', () => {
  const { root } = threeOrders();
  const paths = aos(root, ['check', 'paths', 'ORD-0002', '--from', ORDER_PLACED, '--allow', 'src/b1.js,src/b2.js']);
  assert.equal(paths.status, 0, paths.stdout + paths.stderr);
  assert.match(paths.stdout, /paths: ok \(2 file/);
  const wide = aos(root, ['check', 'paths', 'ORD-0002', '--from', `${ORDER_PLACED}~2`, '--allow', 'src/b1.js,src/b2.js']);
  assert.notEqual(wide.status, 0); // two commits earlier the range holds the work of ORD-0001
  write(root, '.analucia/evidence/ORD-0002/report.md', '# report\n');
  const changed = aos(root, ['check', 'changed-tests', 'ORD-0002', '--from', ORDER_PLACED]);
  assert.equal(changed.status, 0, changed.stdout + changed.stderr);
});

// A delivered ORD-0001 (admitted, run done) whose order file was committed with `base` (or never, when untracked).
function delivered(run, { tracked = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'aos-placed-verify-'));
  write(root, '.analucia/project.json', '{"wip_limit":3}\n');
  writeFileSync(logPath(root), '');
  write(root, '.analucia/orders/ORD-0001.md', ['---', 'id: ORD-0001', 'title: Placed fixture', 'kind: build', 'created: 2026-12-11', 'budget_max_minutes: 60', 'budget_max_attempts: 2', 'risk: low', 'cost_effect: [build]', '---', '', '# ORD-0001', '', '## Acceptance criteria', '', '- [ ] It works.', ''].join('\n'));
  write(root, '.analucia/verify/ORD-0001.json', `${JSON.stringify({ order: 'ORD-0001', checks: [{ name: 'x', run, expect_exit: 0 }] }, null, 2)}\n`);
  write(root, '.analucia/evidence/report.md', 'evidence\n');
  const files = {};
  for (const rel of ['.analucia/orders/ORD-0001.md', '.analucia/verify/ORD-0001.json']) files[rel] = hashLF(readFileSync(join(root, rel)));
  write(root, '.analucia/director.lock', `${JSON.stringify({ written_by: 'director', files }, null, 2)}\n`);
  appendEvent(root, { type: 'record.created', actor: 'director', subject: 'ORD-0001', payload: { pins: { plugin: '0.3.0', specs: {} } } });
  appendEvent(root, { type: 'order.state_changed', actor: 'director', subject: 'ORD-0001', payload: { from: 'draft', to: 'ready' } });
  appendEvent(root, { type: 'order.state_changed', actor: 'director', subject: 'ORD-0001', payload: { from: 'ready', to: 'queued' } });
  git(root, 'init', '-q', '-b', 'trunk');
  if (!tracked) write(root, '.gitignore', '.analucia/orders/\n'); // the order file exists but no commit ever adds it
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'base');
  for (const args of [['run', 'start', 'ORD-0001'], ['run', 'finish', 'ORD-0001', '--outcome', 'done', '--evidence', '.analucia/evidence/report.md']]) {
    const r = aos(root, args);
    assert.equal(r.status, 0, r.stdout + r.stderr);
  }
  return root;
}

test('aos verify resolves {order_placed} once, runs the check resolved and prints the marker like {order_commit}', () => {
  const root = delivered('git cat-file -e {order_placed} && git diff --quiet {order_placed} {order_placed} -- core');
  const placed = head(root);
  const r = aos(root, ['verify', 'ORD-0001']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const evidence = readFileSync(join(root, '.analucia', 'evidence', 'ORD-0001', 'verify-01.txt'), 'utf8');
  assert.ok(evidence.includes(`{order_placed} = ${placed}`), evidence);
  assert.ok(evidence.includes(`resolved: $ git cat-file -e ${placed} && git diff --quiet ${placed} ${placed} -- core`), evidence);
});

test('aos verify fails the check with E_NO_ORDER_PLACED when the order file was never committed', () => {
  const root = delivered('git cat-file -e {order_placed}', { tracked: false });
  const r = aos(root, ['verify', 'ORD-0001']);
  assert.notEqual(r.status, 0);
  const evidence = readFileSync(join(root, '.analucia', 'evidence', 'ORD-0001', 'verify-01.txt'), 'utf8');
  assert.match(evidence, /not run: E_NO_ORDER_PLACED no commit adds \.analucia\/orders\/ORD-0001\.md/);
  assert.match(evidence, /next \(executor\): .*E_NO_ORDER_PLACED\.md/);
});

test('an order whose file was never committed gives E_NO_ORDER_PLACED with a next line', () => {
  const { root } = threeOrders();
  for (const check of [['trailer', 'ORD-0009', '--from', ORDER_PLACED], ['paths', 'ORD-0009', '--from', ORDER_PLACED, '--allow', 'src/**'], ['changed-tests', 'ORD-0009', '--from', ORDER_PLACED]]) {
    const r = aos(root, ['check', ...check]);
    assert.notEqual(r.status, 0, check[0]);
    assert.match(r.stdout + r.stderr, /E_NO_ORDER_PLACED/, check[0]);
  }
  const e = aos(root, ['explain', 'E_NO_ORDER_PLACED']);
  assert.equal(e.status, 0, e.stderr);
  assert.match(e.stdout, /\{order_placed\}/);
  assert.match(e.stdout, /next \(executor\)|executor/);
});
