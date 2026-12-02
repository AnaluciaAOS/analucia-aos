// ORD-0051 part 5 item 1 (OBS-257, AMD-0036): FIRMAR never says OK while GitHub is behind. After every push it makes it
// compares the order branch and the default branch on this computer with `origin`, read from the remote (ls-remote),
// never from the last fetch. A ref "differs" when this computer has commits GitHub lacks (the remote has another commit
// that is not an ancestor of ours, or no such ref). A remote that is only ahead of us holds nothing of ours: not behind.
// The next FIRMAR starts by retrying the push of what differs. Nothing here uses --no-verify or a force.
import { spawnSync } from 'node:child_process';
import { gitNetwork } from './git-timeout.mjs';

const git = (root, args) => spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' });

export function defaultBranchOf(root) {
  const head = git(root, ['symbolic-ref', '-q', '--short', 'refs/remotes/origin/HEAD']).stdout.trim();
  if (head.startsWith('origin/')) return head.slice('origin/'.length);
  for (const b of ['main', 'master']) if (git(root, ['rev-parse', '--verify', '-q', `refs/heads/${b}`]).status === 0) return b;
  return null;
}

// The branches to compare: the one the folder is on and the default branch (when it exists here).
function refsToCompare(root) {
  const branch = git(root, ['rev-parse', '--abbrev-ref', 'HEAD']).stdout.trim();
  const into = defaultBranchOf(root);
  return [...new Set([branch && branch !== 'HEAD' ? branch : null, into].filter(Boolean))]
    .filter((b) => git(root, ['rev-parse', '--verify', '-q', `refs/heads/${b}`]).status === 0);
}

// [{ branch, local, remote }]: what this computer has and GitHub lacks. null when there is no origin or it cannot be
// read (no network): the caller says so instead of OK. [] when GitHub holds everything.
export function behindGithub(root) {
  if (git(root, ['remote', 'get-url', 'origin']).status !== 0) return [];
  const branches = refsToCompare(root);
  if (!branches.length) return [];
  const ls = gitNetwork(root, ['ls-remote', '--heads', 'origin', ...branches.map((b) => `refs/heads/${b}`)]);
  if (ls.status !== 0) return null;
  const remote = new Map(String(ls.stdout).split('\n').map((l) => l.trim().split(/\s+/)).filter((f) => f.length === 2).map(([sha, ref]) => [ref.replace('refs/heads/', ''), sha]));
  const out = [];
  // A remote commit this computer has never seen: fetch it, so "the remote is ahead of us" can be told from "it differs".
  if ([...remote.values()].some((sha) => git(root, ['cat-file', '-e', `${sha}^{commit}`]).status !== 0)) gitNetwork(root, ['fetch', '-q', 'origin']);
  for (const b of branches) {
    const local = git(root, ['rev-parse', `refs/heads/${b}`]).stdout.trim();
    const there = remote.get(b) ?? null;
    if (there === local) continue;
    // The remote is ahead of us (its commit contains ours): it lacks nothing of ours.
    if (there && git(root, ['merge-base', '--is-ancestor', local, there]).status === 0) continue;
    out.push({ branch: b, local, remote: there });
  }
  return out;
}

// Retries the push of each branch that differs (the owner's own push, through the guard; never a force). Returns the
// branches still behind (or null when GitHub cannot be read) and the line git gave for the first refusal.
export function retryPushes(root, { push }) {
  let behind = behindGithub(root);
  if (!behind || !behind.length) return { behind, why: null };
  let why = null;
  for (const b of behind) {
    const r = push(b.branch);
    if (r.status !== 0 && !why) why = r;
  }
  behind = behindGithub(root);
  return { behind, why };
}
