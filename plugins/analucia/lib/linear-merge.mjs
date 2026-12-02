// ORD-0054 part 1 (OBS-261): a merge commit without the trailer of the signed order never reaches the default branch.
// When the order branch holds one, FIRMAR does not push the branch by reference: it takes the order's own commits (the
// non-merge commits the default branch lacks), oldest first, and applies them one by one (cherry-pick, message unchanged,
// so each keeps its trailer; the commit date is kept too) on what GitHub has of the default branch, in a temporary
// worktree outside the owner's folder, removed afterwards. The files of the owner's folder are never touched (OBS-239).
// Nothing here pushes: the caller pushes the result through the guard. Never a force, never --no-verify, never a trailer
// added to a merge.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { orderTrailers } from './guards.mjs';

const git = (root, args, env) => spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', ...(env ? { env: { ...process.env, ...env } } : {}) });
const list = (r) => String(r.stdout ?? '').split('\n').map((s) => s.trim()).filter(Boolean);
const has = (root, ref) => git(root, ['rev-parse', '--verify', '-q', ref]).status === 0;
const firstLine = (r) => `${r.stderr ?? ''}\n${r.stdout ?? ''}`.split('\n').map((l) => l.trim()).find(Boolean) ?? `exit ${r.status}`;

// What the default branch already has, here and on GitHub: the commits of the branch are counted from there.
const known = (root, into) => [`refs/heads/${into}`, `refs/remotes/origin/${into}`].filter((r) => has(root, r));

// The merge commits of `<into>..<branch>` that do not carry the trailer of one of the signed orders `ids`.
export function mergesWithoutTrailer(root, { into, branch = 'HEAD', ids = [] }) {
  return list(git(root, ['rev-list', '--merges', branch, ...known(root, into).map((r) => `^${r}`)]))
    .filter((sha) => !orderTrailers(git(root, ['log', '-1', '--format=%B', sha]).stdout).some((id) => ids.includes(id)));
}

// The order's own commits: the non-merge commits of `<into>..<branch>`, oldest first.
export function ownCommits(root, { into, branch = 'HEAD' }) {
  return list(git(root, ['rev-list', '--reverse', '--topo-order', '--no-merges', branch, ...known(root, into).map((r) => `^${r}`)]));
}

// Applies the order's own commits on origin/<into> (the local <into> when there is no such ref) in a temporary worktree.
//   { status: 'applied', tip, commits }   the new commits, oldest first; `tip` is the last one
//   { status: 'conflict', commit, subject }   one commit does not apply: nothing was kept
//   { status: 'differs', tip }   they apply, but the files are not the ones of the signed branch: nothing to push
//   { status: 'failed', step, why }   a git step failed for another reason
export function applyStraight(root, { into, branch = 'HEAD' }) {
  const commits = ownCommits(root, { into, branch });
  const onto = known(root, into).at(-1);
  if (!onto || !commits.length) return { status: 'failed', step: `git rev-list ${into}..${branch}`, why: 'no commit of the order to apply' };
  const dir = mkdtempSync(join(tmpdir(), 'aos-straight-'));
  try {
    const add = git(root, ['worktree', 'add', '-q', '--detach', dir, onto]);
    if (add.status !== 0) return { status: 'failed', step: 'git worktree add', why: firstLine(add) };
    const base = git(dir, ['rev-parse', 'HEAD']).stdout.trim();
    for (const sha of commits) {
      // The commit date of the original is kept: a commit of a finished run is not dated after it by this step.
      const when = git(root, ['log', '-1', '--format=%cI', sha]).stdout.trim();
      const pick = git(dir, ['cherry-pick', '--keep-redundant-commits', sha], { GIT_COMMITTER_DATE: when, GIT_EDITOR: 'true' });
      if (pick.status === 0) continue;
      const unmerged = list(git(dir, ['diff', '--name-only', '--diff-filter=U'])).length > 0;
      git(dir, ['cherry-pick', '--abort']);
      if (!unmerged) return { status: 'failed', step: `git cherry-pick ${sha.slice(0, 7)}`, why: firstLine(pick) };
      return { status: 'conflict', commit: sha.slice(0, 7), subject: git(root, ['log', '-1', '--format=%s', sha]).stdout.trim() };
    }
    const tip = git(dir, ['rev-parse', 'HEAD']).stdout.trim();
    const tree = (ref) => git(root, ['rev-parse', `${ref}^{tree}`]).stdout.trim();
    if (tree(tip) !== tree(branch)) return { status: 'differs', tip };
    return { status: 'applied', tip, commits: list(git(root, ['rev-list', '--reverse', `${base}..${tip}`])) };
  } finally {
    git(root, ['worktree', 'remove', '--force', dir]);
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* a folder of the temporary area */ }
    git(root, ['worktree', 'prune']);
  }
}

// ORD-0054 part 1 item 5: every non-merge commit of `branch` has an equal patch on `upstream` (`git cherry`).
export function patchesOn(root, branch, upstream) {
  const r = git(root, ['cherry', upstream, branch]);
  return r.status === 0 && !list(r).some((l) => l.startsWith('+'));
}
