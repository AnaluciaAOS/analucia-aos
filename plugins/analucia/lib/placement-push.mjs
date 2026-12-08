// ORD-0071 part 1 (OBS-289): the commit of a placement reaches GitHub. One function, for `aos dispatch` and for FIRMAR.
// The open branch is pushed under its own name, with its upstream (`-u`), so a branch with no upstream is no obstacle. An
// agent never pushes a protected branch: from `main` (or with no branch) the commit goes to a branch of the placement.
// The owner at FIRMAR (`owner: true`) pushes their own open branch, `main` included. Never a force, never --no-verify;
// the pre-push guard judges every push. Nothing here undoes a placement.
import { spawnSync } from 'node:child_process';
import { gitNetwork } from './git-timeout.mjs';
import { protectedPushProblems } from './guards.mjs';
import { currentBranch } from './main-path.mjs';

const git = (root, args) => spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' });

// One line that says why git refused: the guard's code first, then git's own word, then the last line.
export const whyRefused = (r) => {
  const lines = `${r.stderr ?? ''}\n${r.stdout ?? ''}`.split('\n').map((l) => l.trim()).filter(Boolean);
  return lines.find((l) => /\bE_[A-Z_]+\b/.test(l)) ?? lines.find((l) => /rejected|denied|error|fatal/i.test(l)) ?? lines.at(-1) ?? `exit ${r.status}`;
};

export const placementBranch = (ids) => `placement-${String(ids[0]).toLowerCase()}`;

// `commit`: the result of the `git commit` of the placement. Returns { pushed: true, branch } or { pushed: false, branch,
// why }; null when there is no remote "origin" (nothing to reach).
export function pushPlacement(root, ids, { owner = false, commit = null } = {}) {
  if (git(root, ['remote', 'get-url', 'origin']).status !== 0) return null;
  const open = currentBranch(root);
  const named = Boolean(open) && open !== 'HEAD';
  const own = named && (owner || !protectedPushProblems(root, [`refs/heads/${open}`]).length);
  const branch = own ? open : placementBranch(ids);
  if (commit && commit.status !== 0) return { pushed: false, branch, why: whyRefused(commit) };
  const args = own ? ['push', '-u', 'origin', branch] : ['push', 'origin', `HEAD:refs/heads/${branch}`];
  const r = gitNetwork(root, args, owner ? { env: { AOS_OWNER_PUSH: '1' } } : {});
  return r.status === 0 ? { pushed: true, branch } : { pushed: false, branch, why: whyRefused(r) };
}

// The one line, in the owner's language (t is the catalog function).
export const placementPushLine = (t, p) => (p.pushed ? t('place.pushed', { branch: p.branch }) : t('place.push_failed', { why: p.why }));
