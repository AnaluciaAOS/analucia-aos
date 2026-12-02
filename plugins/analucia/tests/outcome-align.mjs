// ORD-0050 part 1 (OBS-244): `aos run finish` refuses an outcome that is not the last line of the report. Tests of other
// rules finish a run with whatever outcome they need; this puts the report's last line in agreement first, so they still
// test their own rule. The tests of the lock itself (executor-lane.test.mjs) do not use it.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function alignOutcome(root, args) {
  const i = args.indexOf('finish');
  if (args[0] !== 'run' || i !== 1) return args;
  const outcome = args[args.indexOf('--outcome') + 1];
  const evidence = args[args.indexOf('--evidence') + 1];
  const p = evidence ? join(root, evidence) : null;
  if (p && outcome && existsSync(p)) {
    const text = readFileSync(p, 'utf8');
    if (/OUTCOME: \S+\s*$/.test(text)) writeFileSync(p, text.replace(/OUTCOME: \S+(\s*)$/, `OUTCOME: ${outcome}$1`));
  }
  // The lock of uncommitted files (E_RUN_UNCOMMITTED) is the executor-lane test's; here a repository is left clean.
  if (existsSync(join(root, '.git'))) {
    const git = (...a) => spawnSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'core.autocrlf=false', ...a], { encoding: 'utf8' });
    const dirty = git('status', '--porcelain', '--untracked-files=all').stdout.split('\n').filter((l) => l.trim() && !l.endsWith(' .analucia/events.jsonl'));
    if (dirty.length) { git('add', '-A'); git('commit', '-q', '-m', 'wip'); }
    if (git('remote').stdout.includes('origin') && git('push', '-q', '--no-verify', 'origin', 'HEAD').status !== 0) {
      // A remote that refuses pushes (a test of the refused push): the lock of unpushed commits is not that test's subject.
      const branch = git('rev-parse', '--abbrev-ref', 'HEAD').stdout.trim();
      git('update-ref', `refs/remotes/origin/${branch}`, 'HEAD');
    }
  }
  return args;
}
