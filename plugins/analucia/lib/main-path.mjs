// ORD-0056 (OBS-229, OBS-243, OBS-262): how a signed order reaches the default branch, in one place. `aos sign` (FIRMAR)
// and `aos next` both read it: the default branch, the signed orders still not on it, and the address of the compare page
// that opens the pull request when FIRMAR cannot bring the work there itself. Nothing here writes.
import { spawnSync } from 'node:child_process';
import { githubSlug } from './cli.mjs';
import { readLog } from './log.mjs';
import { replay } from './state.mjs';

const git = (root, args) => spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' });

export const currentBranch = (root) => git(root, ['rev-parse', '--abbrev-ref', 'HEAD']).stdout.trim();

// The default branch of the repository: what origin/HEAD names, else main, else master. Null when none exists.
export function defaultBranch(root) {
  const head = git(root, ['symbolic-ref', '-q', '--short', 'refs/remotes/origin/HEAD']).stdout.trim();
  if (head.startsWith('origin/')) return head.slice('origin/'.length);
  for (const b of ['main', 'master']) if (git(root, ['rev-parse', '--verify', '-q', `refs/heads/${b}`]).status === 0) return b;
  return null;
}

// The address of the compare page of the repository, `<into>` against the order branch, which opens the pull request
// (expand set to 1). Built from the remote as configured, which is what the owner sees at GitHub. Null when the remote
// is not a GitHub one.
export function pullRequestLink(root, { branch, into }) {
  const raw = git(root, ['config', '--get', 'remote.origin.url']).stdout.trim() || git(root, ['remote', 'get-url', 'origin']).stdout.trim();
  const slug = githubSlug(raw);
  return slug ? `https://github.com/${slug.owner}/${slug.repo}/compare/${into}...${branch}?expand=1` : null;
}

// The closed orders whose commits are on the current branch and not yet on the default branch (no commit of the branch has
// an equal patch there, `git cherry`). Empty on the default branch itself.
export function signedNotOnMain(root) {
  const into = defaultBranch(root);
  const branch = currentBranch(root);
  if (!into || !branch || branch === 'HEAD' || branch === into) return [];
  const ref = git(root, ['rev-parse', '--verify', '-q', `refs/remotes/origin/${into}`]).status === 0 ? `refs/remotes/origin/${into}` : `refs/heads/${into}`;
  const ahead = git(root, ['cherry', ref, 'HEAD']).stdout.split('\n').filter((l) => l.startsWith('+ ')).map((l) => l.slice(2).trim());
  if (!ahead.length) return [];
  const text = git(root, ['log', '--no-walk=unsorted', '--format=%B', ...ahead]).stdout;
  const ids = [...new Set([...text.matchAll(/^Analucia-Order:[ \t]*(\S+)[ \t]*$/gm)].map((m) => m[1]))];
  const orders = replay(readLog(root).events).orders;
  return ids.filter((id) => orders[id]?.state === 'closed');
}
