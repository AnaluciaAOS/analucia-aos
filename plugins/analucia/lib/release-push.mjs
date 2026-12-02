// ORD-0051 part 1 item 4 (OBS-238, OBS-243): publishing to the public repository is one procedure. `aos release push
// <version>` (the executor) builds nothing: it pushes the release commit to the branch `release-<version>` of the public
// repository, alone, with no force, and prints the one address the owner opens; the owner merges there. An executor never
// pushes to `main` of any repository. The check `public-main` (lib/check-library.mjs) judges the result by tree.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { githubSlug } from './cli.mjs';
import { gitNetwork } from './git-timeout.mjs';
import { RuleError } from './state.mjs';

const git = (root, args) => spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' });

// The remote of the public repository: `public_remote` of project.json, else "public".
export function publicRemote(root) {
  try {
    const p = JSON.parse(readFileSync(join(root, '.analucia', 'project.json'), 'utf8')).public_remote;
    if (typeof p === 'string' && p) return p;
  } catch { /* the default */ }
  return 'public';
}

export function releasePush(root, version, { commit = 'HEAD', remote = publicRemote(root) } = {}) {
  if (!/^\d+\.\d+\.\d+(?:[-.\w]*)?$/.test(String(version ?? ''))) throw new RuleError('E_MISSING_FIELD', 'usage: aos release push <version> [--commit <sha>] [--remote <name>] (the version looks like 0.10.0)');
  const sha = git(root, ['rev-parse', '--verify', '-q', `${commit}^{commit}`]);
  if (sha.status !== 0) throw new RuleError('E_FILE_MISSING', `the commit ${JSON.stringify(commit)} does not exist in this repository`);
  const url = git(root, ['remote', 'get-url', remote]);
  if (url.status !== 0) throw new RuleError('E_FILE_MISSING', `there is no remote named "${remote}": add the public repository as a remote of that name (or name it in "public_remote" of .analucia/project.json)`);
  const branch = `release-${version}`;
  const p = gitNetwork(root, ['push', remote, `${sha.stdout.trim()}:refs/heads/${branch}`]);
  if (p.status !== 0) throw new RuleError('E_BACKUP', `the push of ${branch} to ${remote} failed: ${(p.stderr || p.stdout || `exit ${p.status}`).trim().split('\n').at(-1)}`);
  const slug = githubSlug(url.stdout.trim());
  return { branch, remote, commit: sha.stdout.trim(), address: slug ? `https://github.com/${slug.owner}/${slug.repo}/compare/main...${branch}?expand=1` : url.stdout.trim() };
}
