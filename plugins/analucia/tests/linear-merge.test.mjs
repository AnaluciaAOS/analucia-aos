// ORD-0054 part 1 (OBS-261): a merge commit without the trailer of the signed order never reaches main. When the order
// branch ends in one, FIRMAR applies the order's own commits on what GitHub has of main, one by one, each with its
// trailer, in a temporary worktree outside the owner's folder, pushes the result through the guard, fetches and moves the
// local main there by reference. A commit that conflicts: nothing is pushed and one line says which. A straight branch
// goes by reference as before. The cleanup counts a branch as merged when each non-merge commit has an equal patch on main.
// Scratch repositories with a local bare remote and the push guard of the product (`aos install-git-hooks`).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { deleteOrderBranch } from '../lib/branches.mjs';
import { trailerProblems } from '../lib/guards.mjs';
import { mergesWithoutTrailer, ownCommits } from '../lib/linear-merge.mjs';
import { hashLF } from '../lib/lock.mjs';
import { appendEvent, logPath, readLog } from '../lib/log.mjs';
import { catalog } from '../lib/onboarding.mjs';
import { sign } from '../lib/sign.mjs';
import { replay } from '../lib/state.mjs';
import { alignOutcome } from './outcome-align.mjs';

const AOS = fileURLToPath(new URL('../bin/aos.mjs', import.meta.url));
const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
delete env.CLAUDE_PROJECT_DIR;
delete env.CLAUDE_CODE_SESSION_ID;
const aos = (root, args) => spawnSync(process.execPath, [AOS, ...alignOutcome(root, args), '--root', root], { encoding: 'utf8', input: '', env });
const git = (cwd, ...args) => spawnSync('git', ['-C', cwd, '-c', 'core.autocrlf=false', ...args], { encoding: 'utf8' });
const rev = (cwd, ref) => git(cwd, 'rev-parse', ref).stdout.trim();
const lines = (r) => r.stdout.split('\n').filter(Boolean);
const ID = 'ORD-0001';
const AN_HOUR_AGO = new Date(Date.now() - 3600e3).toISOString();

// A project on main with a bare remote and the push guard as the real projects have it, then a branch `work` (pushed)
// with one delivered order on it. `workFiles`: more files of the order's commit.
function delivered({ workFiles = {} } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'aos-straight-test-'));
  const a = join(root, '.analucia');
  for (const d of ['orders', 'verify', 'evidence']) mkdirSync(join(a, d), { recursive: true });
  writeFileSync(join(a, 'project.json'), `${JSON.stringify({ wip_limit: 2, locale: 'en', github_owner: 'example' })}\n`);
  writeFileSync(logPath(root), '');
  writeFileSync(join(a, 'evidence', 'report.md'), '# r\n\n## Evidencia\n\nx\n\nOUTCOME: done\n');
  writeFileSync(join(a, 'orders', `${ID}.md`), ['---', `id: ${ID}`, 'title: T', 'kind: fix', 'created: 2026-11-14', 'budget_max_minutes: 30', 'budget_max_attempts: 2', '---', '', '## Acceptance criteria', '', '- [ ] x', ''].join('\n'));
  writeFileSync(join(a, 'verify', `${ID}.json`), JSON.stringify({ order: ID, checks: [{ name: 'c', run: 'exit 0', expect_exit: 0 }] }));
  const files = {};
  for (const rel of [`.analucia/orders/${ID}.md`, `.analucia/verify/${ID}.json`]) files[rel] = hashLF(readFileSync(join(root, rel)));
  writeFileSync(join(a, 'director.lock'), JSON.stringify({ files }));
  appendEvent(root, { type: 'record.created', actor: 'director', subject: ID });
  appendEvent(root, { type: 'order.state_changed', actor: 'director', subject: ID, payload: { from: 'draft', to: 'ready' } });
  appendEvent(root, { type: 'order.state_changed', actor: 'director', subject: ID, payload: { from: 'ready', to: 'queued' } });
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.name', 't');
  git(root, 'config', 'user.email', 't@example.com');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'base');
  const bare = mkdtempSync(join(tmpdir(), 'aos-straight-bare-'));
  git(bare, 'init', '-q', '--bare', '-b', 'main');
  git(root, 'remote', 'add', 'origin', bare);
  git(root, 'push', '-q', '-u', 'origin', 'main');
  assert.equal(aos(root, ['install-git-hooks']).status, 0);
  // The scratch remote is a local folder; the real ones are HTTPS GitHub remotes whose URL user is the account. The
  // hook (the one the tool wrote) is given that URL, so the real guard runs on every push, trailers and account included.
  const hook = join(root, '.githooks', 'pre-push');
  writeFileSync(hook, readFileSync(hook, 'utf8').split('"$2"').join('"https://example@github.com/example/scratch.git"'), { mode: 0o755 });
  git(root, 'config', '--local', 'credential.https://github.com.username', 'example');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'Director: git hooks');
  git(root, 'push', '-q', '--no-verify', 'origin', 'main'); // set-up only: the hook is the thing under test afterwards
  assert.equal(git(root, 'config', '--local', 'core.hooksPath').stdout.trim(), '.githooks');
  git(root, 'switch', '-q', '-c', 'work');
  assert.equal(aos(root, ['run', 'start', ID]).status, 0);
  writeFileSync(join(root, 'work.txt'), 'done\n');
  for (const [p, body] of Object.entries(workFiles)) writeFileSync(join(root, p), body);
  git(root, 'add', 'work.txt', ...Object.keys(workFiles));
  // dated an hour ago: the test reads that the commit date is kept when the commit is applied on main
  const c = spawnSync('git', ['-C', root, 'commit', '-q', '-m', `work\n\nAnalucia-Order: ${ID}`], { encoding: 'utf8', env: { ...env, GIT_COMMITTER_DATE: AN_HOUR_AGO } });
  assert.equal(c.status, 0, c.stderr);
  assert.equal(aos(root, ['run', 'finish', ID, '--outcome', 'done', '--evidence', '.analucia/evidence/report.md']).status, 0);
  const pu = git(root, 'push', '-q', '-u', 'origin', 'work');
  assert.equal(pu.status, 0, pu.stderr);
  return { root, bare };
}

// Another computer moves main on the remote with one file. Returns the commit main is on there.
function otherComputerPushesToMain(bare, file, body) {
  const other = mkdtempSync(join(tmpdir(), 'aos-straight-other-'));
  git(other, 'clone', '-q', bare, '.');
  git(other, 'config', 'user.name', 'o');
  git(other, 'config', 'user.email', 'o@example.com');
  writeFileSync(join(other, file), body);
  git(other, 'add', '-A');
  git(other, 'commit', '-q', '-m', 'other\n\nAnalucia-Order: ORD-0099');
  const p = git(other, 'push', '-q', '--no-verify', 'origin', 'main');
  assert.equal(p.status, 0, p.stderr);
  return rev(other, 'HEAD');
}

// The branch is brought up to date with a merge commit that carries no trailer (as the button of GitHub makes it), and
// that merge is already on the remote branch.
function mergeMainWithoutTrailer(root, ...strategy) {
  assert.equal(git(root, 'fetch', '-q', 'origin', 'main').status, 0);
  const m = git(root, 'merge', '-q', ...strategy, '-m', "Merge branch 'main' into work", 'origin/main');
  assert.equal(m.status, 0, m.stderr + m.stdout);
  assert.equal(git(root, 'push', '-q', '--no-verify', 'origin', 'work').status, 0); // set-up only
}

const owner = (answers) => {
  const out = [];
  const prompts = [];
  return { isTTY: true, lines: out, prompts, out: (s) => out.push(s), ask: async (q) => { prompts.push(q); return answers.length ? answers.shift() : ''; } };
};
const stateOf = (root, id) => replay(readLog(root).events).orders[id].state;
const parents = (cwd, sha) => git(cwd, 'rev-list', '--parents', '-n', '1', sha).stdout.trim().split(' ').slice(1);
const worktrees = (root) => lines(git(root, 'worktree', 'list', '--porcelain')).filter((l) => l.startsWith('worktree '));

test('a branch that ends in a merge commit without trailer reaches main as straight commits, each with its trailer, same tree, the folder untouched', async () => {
  const { root, bare } = delivered();
  const otherHead = otherComputerPushesToMain(bare, 'other.txt', 'x\n');
  mergeMainWithoutTrailer(root);
  assert.equal(mergesWithoutTrailer(root, { into: 'main', ids: [ID] }).length, 1, 'the branch holds one merge commit without the trailer');
  const original = ownCommits(root, { into: 'main' });
  assert.equal(original.length, 1, 'the order has one commit of its own before the signature');
  writeFileSync(join(root, 'loose.txt'), 'a loose change nobody committed\n'); // untracked
  const o = owner(['close', 'merge']);
  const r = await sign(root, o);
  const text = o.lines.join('\n');
  assert.deepEqual(r.signed, [ID], text);
  assert.equal(r.merged?.done, true, text);
  assert.equal(r.merged.straight, 2, 'the commit of the order and the sign-off');
  assert.match(o.prompts.at(-1), /merge commit that does not carry the mark of the order.*one by one.*Type MERGE/);
  assert.match(text, /main now holds the signed work/);
  // main of the remote: the commit of the other computer, then the order's own commits, none of them a merge
  const onMain = lines(git(bare, 'rev-list', '--reverse', `${otherHead}..main`));
  assert.equal(onMain.length, 2);
  assert.deepEqual(parents(bare, onMain[0]), [otherHead], 'applied on what GitHub had of main');
  for (const c of onMain) {
    assert.equal(parents(bare, c).length, 1, `${c} is not a merge commit`);
    assert.match(git(bare, 'log', '-1', '--format=%B', c).stdout, new RegExp(`^Analucia-Order: ${ID}$`, 'm'));
  }
  assert.equal(git(bare, 'log', '-1', '--format=%B', onMain[0]).stdout, git(root, 'log', '-1', '--format=%B', original[0]).stdout, 'the message is unchanged');
  assert.equal(git(bare, 'log', '-1', '--format=%cI', onMain[0]).stdout, git(root, 'log', '-1', '--format=%cI', original[0]).stdout, 'the commit date is unchanged');
  assert.deepEqual(trailerProblems(root, onMain, { started: new Set([ID]) }).trailers, [], 'the guard finds no code commit without its trailer');
  assert.equal(rev(bare, 'main^{tree}'), rev(root, 'work^{tree}'), 'the same files as the signed branch');
  assert.equal(rev(root, 'main'), rev(bare, 'main'), 'the local main moved there by reference');
  assert.equal(rev(root, 'origin/main'), rev(bare, 'main'), 'fetched');
  // the folder: same branch, the loose file as it was, nothing changed, no worktree left
  assert.equal(git(root, 'rev-parse', '--abbrev-ref', 'HEAD').stdout.trim(), 'work');
  assert.equal(readFileSync(join(root, 'loose.txt'), 'utf8'), 'a loose change nobody committed\n');
  assert.equal(git(root, 'status', '--porcelain').stdout.trim(), '?? loose.txt');
  assert.equal(worktrees(root).length, 1, 'the temporary worktree was removed');
  // GitHub equals this computer: no ERROR line
  assert.equal(r.behind, undefined, text);
  assert.doesNotMatch(text, /ERROR/);
  assert.equal(stateOf(root, ID), 'closed');
});

test('a commit that conflicts pushes nothing and says in one line which commit and that the director decides', async () => {
  const { root, bare } = delivered({ workFiles: { 'shared.txt': 'mine\n' } });
  const otherHead = otherComputerPushesToMain(bare, 'shared.txt', 'theirs\n');
  mergeMainWithoutTrailer(root, '-s', 'ours'); // the conflict was settled by hand in the merge commit
  const main = rev(root, 'main');
  const o = owner(['close', 'merge']);
  const r = await sign(root, o);
  const text = o.lines.join('\n');
  assert.deepEqual(r.signed, [ID], text);
  assert.equal(r.merged?.done, false, text);
  const said = o.lines.filter((l) => /Nothing went to main/.test(l));
  assert.equal(said.length, 1, text);
  assert.match(said[0], /^Nothing went to main: the commit [0-9a-f]{7} \(work\) conflicts with what main already has\. Nothing was sent.*the director decides/);
  assert.equal(rev(bare, 'main'), otherHead, 'nothing was pushed to main');
  assert.equal(rev(root, 'main'), main, 'the local main was not moved');
  assert.equal(rev(bare, 'work'), rev(root, 'work'), 'the signed branch is on GitHub');
  assert.equal(git(root, 'status', '--porcelain').stdout.trim(), '', 'the folder is as it was');
  assert.equal(worktrees(root).length, 1, 'the temporary worktree was removed');
  assert.doesNotMatch(text, /--no-verify|--force/);
  // the owner's line, in Spanish
  assert.match(catalog('es')('sign.merge_conflict', { into: 'main', commit: 'abc1234', subject: 'work' }), /^No pasé nada a main: el commit abc1234 \(work\) choca con lo que ya tiene main\..*el director decide/);
});

test('a straight branch goes to main by reference, as before', async () => {
  const { root, bare } = delivered();
  assert.deepEqual(mergesWithoutTrailer(root, { into: 'main', ids: [ID] }), []);
  const o = owner(['close', 'merge']);
  const r = await sign(root, o);
  assert.equal(r.merged?.done, true, o.lines.join('\n'));
  assert.equal(r.merged.straight, undefined);
  assert.match(o.prompts.at(-1), /fast-forward/);
  assert.equal(rev(bare, 'main'), rev(root, 'work'), 'main of the remote is the commit of the branch itself');
  assert.equal(rev(root, 'main'), rev(root, 'work'));
});

test('a merge commit that carries the trailer of the signed order still goes by reference', async () => {
  const { root, bare } = delivered();
  // another computer placed an order on main (a director file: the guard asks no trailer for it)
  otherComputerPushesToMain(bare, '.analucia/orders/ORD-0099.md', 'another order\n');
  // FIRMAR brings the branch up to date itself: its merge commit carries the trailer (ORD-0051 part 5)
  const o = owner(['close', 'merge']);
  const r = await sign(root, o);
  assert.equal(r.merged?.done, true, o.lines.join('\n'));
  assert.equal(r.merged.straight, undefined);
  assert.equal(rev(bare, 'main'), rev(root, 'work'));
  assert.equal(parents(bare, 'main').length, 2, 'main is on the merge commit FIRMAR made');
  assert.match(git(bare, 'log', '-1', '--format=%B', 'main').stdout, new RegExp(`^Analucia-Order: ${ID}$`, 'm'));
});

test('the cleanup keeps a branch while one of its commits has no equal patch on main, and deletes it once each has one', () => {
  const g = (cwd, ...args) => { const r = git(cwd, ...args); assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`); return r; };
  const root = mkdtempSync(join(tmpdir(), 'aos-straight-clean-'));
  const bare = mkdtempSync(join(tmpdir(), 'aos-straight-clean-bare-'));
  g(bare, 'init', '-q', '--bare', '-b', 'main');
  g(root, 'init', '-q', '-b', 'main');
  g(root, 'config', 'user.name', 't');
  g(root, 'config', 'user.email', 't@example.com');
  const commit = (file, message) => { writeFileSync(join(root, file), `${file}\n`); g(root, 'add', '-A'); g(root, 'commit', '-q', '-m', message); return rev(root, 'HEAD'); };
  commit('a.txt', 'base');
  g(root, 'remote', 'add', 'origin', bare);
  g(root, 'push', '-q', '-u', 'origin', 'main');
  g(root, 'switch', '-q', '-c', 'ord-0001-x');
  const one = commit('b.txt', 'one');
  const two = commit('c.txt', 'two');
  g(root, 'push', '-q', '-u', 'origin', 'ord-0001-x');
  g(root, 'switch', '-q', 'main');
  commit('m.txt', 'main moved');
  g(root, 'cherry-pick', one);
  g(root, 'push', '-q', 'origin', 'main');
  const said = [];
  const kept = deleteOrderBranch(root, 'ORD-0001', { out: (s) => said.push(s) });
  assert.equal(kept.deleted, null);
  assert.equal(said.length, 1, 'one line says so');
  assert.match(said[0], /the branch ord-0001-x was not deleted: its commits are not all on main/);
  assert.notEqual(git(root, 'branch', '--list', 'ord-0001-x').stdout.trim(), '');
  // the second commit applied too, but not yet on GitHub: the branch still stays
  g(root, 'cherry-pick', two);
  assert.equal(deleteOrderBranch(root, 'ORD-0001', { out: (s) => said.push(s) }).deleted, null);
  assert.match(said.at(-1), /not all on main on origin/);
  g(root, 'push', '-q', 'origin', 'main');
  const gone = deleteOrderBranch(root, 'ORD-0001', { out: (s) => said.push(s) });
  assert.equal(gone.deleted, 'ord-0001-x', said.join('\n'));
  assert.equal(git(root, 'branch', '--list', 'ord-0001-x').stdout.trim(), '');
  assert.equal(git(bare, 'branch', '--list', 'ord-0001-x').stdout.trim(), '', 'deleted on origin too');
  assert.ok(existsSync(join(root, 'b.txt')) && existsSync(join(root, 'c.txt')));
});
