// ORD-0077 (OBS-379): the identity of a suite call. The whole suite takes half an hour and ran three times per order
// (placement baseline, the executor's run, `aos verify`). When the code, the command and the baseline are the same the
// answer is the same, so a recorded passing result is reused.
//
// The identity is a hash of: every tracked file outside `.analucia/` as `git ls-files -s` gives it (mode, blob, path),
// the test command, the hash of the baseline of the order (only when asked) and the Node version. It is null when it
// cannot be trusted: not a git tree, a tracked file outside `.analucia/` with uncommitted changes, an untracked file
// that is not ignored, or a project without a test command.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readProject } from './cost.mjs';

const git = (root, args) => spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
const sha = (text) => createHash('sha256').update(text).digest('hex');
const OUTSIDE = ['--', '.', ':(exclude).analucia'];

// The identity of the code and the command (no baseline): what a placement baseline matches on.
export function codeIdentity(root) {
  const command = readProject(root)?.tests?.command;
  if (!command) return null;
  const inside = git(root, ['rev-parse', '--is-inside-work-tree']);
  if (inside.status !== 0 || inside.stdout.trim() !== 'true') return null;
  const dirty = git(root, ['status', '--porcelain', '--untracked-files=all', ...OUTSIDE]);
  if (dirty.status !== 0 || dirty.stdout.trim()) return null;
  const files = git(root, ['ls-files', '-s', ...OUTSIDE]);
  if (files.status !== 0 || !files.stdout) return null;
  return sha(JSON.stringify({ files: sha(files.stdout), command, node: process.version }));
}

// The full identity of a suite call of the order `id`: the code identity plus the hash of its tests-baseline.json
// ('none' when the order has no baseline yet). Null when it cannot be computed.
export function suiteIdentity(root, id) {
  const code = codeIdentity(root);
  if (code === null) return null;
  let baseline = 'none';
  try { baseline = sha(readFileSync(join(root, '.analucia', 'evidence', id, 'tests-baseline.json'))); } catch { /* no baseline */ }
  return sha(`${code}\n${baseline}`);
}
