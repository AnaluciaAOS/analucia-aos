// ORD-0051 part 6 item 4 (OBS-214): an approval covers one commit. The verification the owner signs on records the commit of the
// order's branch it ran on; any commit that comes after it on that branch, other than the log, the evidence and the director's
// files (the paths that need no trailer), voids it: FIRMAR says which commits came after and checks again. One function for the
// signature and, through `contentCommitsSince` in review.mjs, for the approval of a document.
import { spawnSync } from 'node:child_process';
import { isOwnerDirectorPath } from './guards.mjs';
import { resolveOrderCommit } from './verify-refs.mjs';

const git = (root, args) => spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', timeout: 60000 });

// The newest tip of the local branches of the order (`ord-0051-…`), or the newest commit with its trailer, or null.
export function orderTip(root, id) {
  const refs = git(root, ['for-each-ref', '--sort=-committerdate', '--format=%(objectname)', `refs/heads/${String(id).toLowerCase()}-*`]);
  const first = refs.status === 0 ? refs.stdout.split('\n').find(Boolean) : null;
  return first || resolveOrderCommit(root, id) || null;
}

// The commits in (base, tip] that change something other than the log, the evidence and the director's files:
// [{ sha, subject }], oldest first. [] when git cannot say.
export function commitsAfter(root, base, tip) {
  if (!base || !tip || base === tip) return [];
  if (git(root, ['merge-base', '--is-ancestor', base, tip]).status !== 0) return [];
  const log = git(root, ['log', '--reverse', '--format=%H%x09%s', `${base}..${tip}`]);
  if (log.status !== 0) return [];
  const out = [];
  for (const line of log.stdout.split('\n').filter(Boolean)) {
    const [sha, ...subject] = line.split('\t');
    const files = git(root, ['diff-tree', '--no-commit-id', '--name-only', '-r', '-m', '--first-parent', sha]).stdout.split('\n').filter(Boolean);
    if (files.some((f) => !isOwnerDirectorPath(f))) out.push({ sha: sha.slice(0, 7), subject: subject.join('\t') });
  }
  return out;
}

// The commits that came after the last verification of `id` (the commit it recorded), or [] when none or none was recorded.
export function commitsAfterVerification(root, id, verifiedEvidence) {
  const base = verifiedEvidence?.commit;
  if (typeof base !== 'string' || !base) return [];
  return commitsAfter(root, base, orderTip(root, id));
}

export const listLine = (commits) => commits.slice(0, 6).map((c) => `${c.sha} ${c.subject}`.slice(0, 80)).join('; ') + (commits.length > 6 ? `; … (${commits.length - 6} more)` : '');
