// ORD-0050 part 6 item 3 (OBS-234): after FIRMAR closed an order and its merge is on main and pushed, FIRMAR deletes that
// order's branch, local and on origin, and says in one line which one. A branch whose commits are not all on main (local
// and origin) is never deleted, and it says so instead. It runs at the owner's terminal, with his own permissions; an
// agent session never runs it. No owner question.
import { spawnSync } from 'node:child_process';
import { gitNetwork } from './git-timeout.mjs';
import { patchesOn } from './linear-merge.mjs';

const git = (root, args) => spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' });
const ok = (root, args) => git(root, args).status === 0;

// { deleted: <branch>|null, branches: [...] }. `into`: the default branch the order was merged into.
export function deleteOrderBranch(root, orderId, { out = () => {}, into = 'main' } = {}) {
  const prefix = `${orderId.toLowerCase()}-`;
  const current = git(root, ['rev-parse', '--abbrev-ref', 'HEAD']).stdout.trim();
  const branches = git(root, ['for-each-ref', '--format=%(refname:short)', 'refs/heads/']).stdout.split('\n').map((s) => s.trim()).filter((b) => b.startsWith(prefix));
  if (!branches.length) return { deleted: null, branches };
  let deleted = null;
  for (const b of branches) {
    // ORD-0054 part 1 item 5: merged also means that each non-merge commit of the branch has an equal patch on the
    // default branch (`git cherry`): the order's commits were applied there one by one, the branch itself is not an ancestor.
    const ancestorOf = (ref) => ok(root, ['merge-base', '--is-ancestor', `refs/heads/${b}`, ref]);
    const on = (ref) => ancestorOf(ref) || patchesOn(root, `refs/heads/${b}`, ref);
    const onMain = on(`refs/heads/${into}`);
    const pushed = !ok(root, ['rev-parse', '--verify', '-q', `refs/remotes/origin/${into}`]) || on(`refs/remotes/origin/${into}`);
    if (!onMain || !pushed) { out(`${orderId}: the branch ${b} was not deleted: its commits are not all on ${into}${onMain ? ' on origin' : ''}.`); continue; }
    if (b === current) { out(`${orderId}: the branch ${b} was not deleted: it is the branch you are on.`); continue; }
    // A branch whose commits are on the default branch by equal patch is not an ancestor of it: git needs -D to let it go.
    const local = git(root, ['branch', ancestorOf(`refs/heads/${into}`) ? '-d' : '-D', b]);
    if (local.status !== 0) { out(`${orderId}: the branch ${b} was not deleted: ${(local.stderr || local.stdout).trim().split('\n')[0]}`); continue; }
    let where = 'local';
    if (ok(root, ['rev-parse', '--verify', '-q', `refs/remotes/origin/${b}`])) {
      const remote = gitNetwork(root, ['push', 'origin', '--delete', b], { env: { AOS_OWNER_PUSH: '1' } });
      where = remote.status === 0 ? 'local and on origin' : 'local only (origin refused)';
    }
    out(`${orderId}: deleted the branch ${b} (${where}).`);
    deleted = b;
  }
  return { deleted, branches };
}
