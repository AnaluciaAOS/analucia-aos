// ORD-0071 part 1 (OBS-289): the commit of a placement reaches GitHub, from `aos dispatch` and from FIRMAR. The remote is a
// local bare repository. An agent never pushes `main`; a refused push is said in one line and loses nothing.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { dispatch } from '../lib/dispatch.mjs';
import { dispatchLines } from '../lib/first-run.mjs';
import { appendEvent, logPath, readLog } from '../lib/log.mjs';
import { catalog } from '../lib/onboarding.mjs';
import { sign } from '../lib/sign.mjs';
import { replay } from '../lib/state.mjs';

delete process.env.CLAUDE_PROJECT_DIR;
const git = (cwd, ...args) => spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });
const rev = (cwd, ref) => git(cwd, 'rev-parse', '--verify', '-q', ref).stdout.trim();

const ID = 'DEMO-0001';
const DECISION = 'Aprobado por el dueño: hacer la orden de prueba';
const ORDER = ['---', `id: ${ID}`, 'title: Title', 'kind: fix', 'created: 2026-11-14', 'budget_max_minutes: 30', 'budget_max_attempts: 3', 'risk: low', 'cost_effect: none', `decision: ${DECISION}`, '---', '', '## Acceptance criteria', '', '- [ ] x', ''].join('\n');

// A project on `branch` ('main' or the branch of an earlier order), with a bare remote that holds main. `upstream`: the
// earlier branch was pushed and tracks the remote. The draft of the order waits, with the owner's decision recorded.
function project({ branch = 'ord-0001-earlier', upstream = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'aos-placed-'));
  const bare = mkdtempSync(join(tmpdir(), 'aos-placed-bare-'));
  const a = join(root, '.analucia');
  for (const d of ['drafts', 'evidence', 'orders', 'verify']) mkdirSync(join(a, d), { recursive: true });
  writeFileSync(join(a, 'project.json'), `${JSON.stringify({ wip_limit: 1, locale: 'en', project_code: 'DEMO' })}\n`);
  writeFileSync(logPath(root), '');
  git(bare, 'init', '-q', '--bare', '-b', 'main');
  git(root, 'init', '-q', '-b', 'main');
  for (const [k, v] of [['user.name', 't'], ['user.email', 't@example.com'], ['core.autocrlf', 'false']]) git(root, 'config', k, v);
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'base');
  git(root, 'remote', 'add', 'origin', bare);
  git(root, 'push', '-q', '-u', 'origin', 'main');
  if (branch !== 'main') {
    git(root, 'switch', '-q', '-c', branch);
    git(root, 'commit', '-q', '--allow-empty', '-m', 'earlier work');
    if (upstream) git(root, 'push', '-q', '-u', 'origin', branch);
  }
  writeFileSync(join(a, 'drafts', `${ID}.md`), ORDER);
  writeFileSync(join(a, 'drafts', `${ID}.request.md`), '- a point of the request => the draft');
  writeFileSync(join(a, 'drafts', `${ID}.json`), `${JSON.stringify({ order: ID, checks: [{ name: 'the check', run: 'exit 0', expect_exit: 0 }] })}\n`);
  appendEvent(root, { type: 'decision.recorded', actor: 'owner', subject: ID, payload: { text: DECISION, source: null, orders: [ID] } });
  return { root, bare };
}
const placement = (root) => git(root, 'log', '-1', '--format=%H %s').stdout.trim().split(' ');
const queued = (root) => replay(readLog(root).events).orders[ID]?.state;
const placedBy = (r) => r.did.find((d) => d.placed);

test('from the branch of an earlier order the remote carries the placement commit', () => {
  const { root, bare } = project();
  const r = dispatch(root);
  const [sha, subject] = placement(root);
  assert.equal(subject, 'Dispatcher:');
  assert.equal(rev(bare, 'refs/heads/ord-0001-earlier'), sha);
  assert.deepEqual(placedBy(r).push, { pushed: true, branch: 'ord-0001-earlier' });
  assert.ok(dispatchLines(r, catalog('en'), root).includes('The placement is on GitHub, in the branch ord-0001-earlier.'));
});

test('the same from a branch with no upstream', () => {
  const { root, bare } = project({ upstream: false });
  assert.equal(rev(bare, 'refs/heads/ord-0001-earlier'), '', 'the branch is not on the remote yet');
  dispatch(root);
  assert.equal(rev(bare, 'refs/heads/ord-0001-earlier'), placement(root)[0]);
  assert.equal(git(root, 'rev-parse', '--abbrev-ref', '@{upstream}').stdout.trim(), 'origin/ord-0001-earlier');
});

test('from main the remote main is unchanged and the commit is on the remote', () => {
  const { root, bare } = project({ branch: 'main' });
  const before = rev(bare, 'refs/heads/main');
  const r = dispatch(root);
  assert.equal(rev(bare, 'refs/heads/main'), before);
  assert.equal(rev(bare, 'refs/heads/placement-demo-0001'), placement(root)[0]);
  assert.deepEqual(placedBy(r).push, { pushed: true, branch: 'placement-demo-0001' });
});

test('a refused push is said in one line and loses nothing', () => {
  const { root, bare } = project();
  const hook = join(bare, 'hooks', 'pre-receive');
  mkdirSync(join(bare, 'hooks'), { recursive: true });
  writeFileSync(hook, '#!/bin/sh\necho "the remote is closed" >&2\nexit 1\n');
  chmodSync(hook, 0o755);
  const before = rev(bare, 'refs/heads/ord-0001-earlier');
  const r = dispatch(root);
  assert.equal(rev(bare, 'refs/heads/ord-0001-earlier'), before);
  assert.equal(placedBy(r).push.pushed, false);
  const said = dispatchLines(r, catalog('en'), root).filter((l) => /did not reach GitHub/.test(l));
  assert.equal(said.length, 1);
  assert.doesNotMatch(said[0], /\n/);
  assert.equal(queued(root), 'queued', 'the placement stays recorded');
  assert.equal(placement(root)[1], 'Dispatcher:', 'and committed here');
  assert.ok(existsSync(join(root, '.analucia', 'orders', `${ID}.md`)));
});

for (const [branch, upstream] of [['ord-0001-earlier', false], ['main', true]]) {
  test(`FIRMAR pushes the open branch with the placement (${branch})`, async () => {
    const { root, bare } = project({ branch, upstream });
    const said = [];
    // Only the placement is confirmed; every other question is left with Enter.
    let asked = 0;
    await sign(root, { isTTY: true, ask: async () => (asked++ === 0 ? 'PLACE' : ''), out: (l) => said.push(l) });
    assert.equal(queued(root), 'queued');
    const sha = git(root, 'log', '--format=%H', '--grep', '^Director: DEMO-0001 placed', '-1').stdout.trim();
    assert.ok(sha, said.join('\n'));
    assert.equal(git(bare, 'merge-base', '--is-ancestor', sha, `refs/heads/${branch}`).status, 0, said.join('\n'));
    assert.ok(said.includes(`The placement is on GitHub, in the branch ${branch}.`), said.join('\n'));
  });
}
