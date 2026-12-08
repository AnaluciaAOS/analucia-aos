// ORD-0064: an order waits for its review on its own branch. One definition of "the branch of an order" and one way to
// switch to it, used by `aos run finish` (outcome done), `aos verify` and {order_commit}.
// A branch is switched only with a clean tree, the log and the evidence aside; never forced, never discarding a change.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { halfLockLines, halfPlacedChange } from './half-placed.mjs';
import { LOCK_REL } from './lock.mjs';
import { RuleError } from './state.mjs';

const LOG = '.analucia/events.jsonl';
const isAside = (rel) => rel === LOG || rel.startsWith('.analucia/evidence/');

const run = (root, args, opts = {}) => spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', timeout: 60000, maxBuffer: 256 * 1024 * 1024, ...opts });
const lines = (r) => (r.status === 0 ? r.stdout.split('\n').map((l) => l.trim()).filter(Boolean) : []);

// The checked-out branch, or null (detached HEAD, or no git).
export function currentBranch(root) {
  return lines(run(root, ['symbolic-ref', '--short', '-q', 'HEAD']))[0] ?? null;
}

export const headCommit = (root) => lines(run(root, ['rev-parse', '--verify', '-q', 'HEAD']))[0] ?? null;

// The branch of an order: the local branch whose name starts with the ID in lowercase and a hyphen; when there is none,
// the remote one of the same name; when there is none, null (the current branch counts, as for an order done on main).
// Of several, the checked-out one, else the one with the newest commit.
export function orderBranch(root, id) {
  const prefix = `${String(id).toLowerCase()}-`;
  const refs = (pattern) => lines(run(root, ['for-each-ref', '--sort=-committerdate', '--format=%(refname)', pattern]));
  const local = refs(`refs/heads/${prefix}*`).map((ref) => ref.slice('refs/heads/'.length));
  if (local.length) {
    const here = currentBranch(root);
    const name = local.includes(here) ? here : local[0];
    return { name, ref: `refs/heads/${name}`, remote: false };
  }
  const remote = refs(`refs/remotes/*/${prefix}*`);
  const ref = remote.find((r) => r.startsWith('refs/remotes/origin/')) ?? remote[0];
  return ref ? { name: ref.split('/').slice(3).join('/'), ref, remote: true } : null;
}

export const trailerPattern = (id) => `^Analucia-Order: ${String(id).replace(/[.]/g, '\\.')}$`;

// The tracked or new, not ignored, files that differ from HEAD: paths relative to the project root (null outside it).
function changedPaths(root) {
  const prefix = lines(run(root, ['rev-parse', '--show-prefix']))[0] ?? '';
  const r = run(root, ['status', '--porcelain', '-z', '--untracked-files=all']);
  if (r.status !== 0) return null;
  const parts = r.stdout.split('\0');
  const out = [];
  for (let i = 0; i < parts.length; i++) {
    if (!parts[i]) continue;
    const state = parts[i].slice(0, 2);
    const paths = [parts[i].slice(3)];
    if (/[RC]/.test(state)) paths.push(parts[++i]); // a rename or a copy names its origin next
    for (const p of paths) out.push({ shown: p, rel: p.startsWith(prefix) ? p.slice(prefix.length) : null });
  }
  return out;
}

const blob = (root, ref, rel) => {
  const r = run(root, ['show', `${ref}:./${rel}`], { encoding: 'buffer' });
  return r.status === 0 ? r.stdout : null;
};
const onDisk = (root, rel) => (existsSync(join(root, rel)) ? readFileSync(join(root, rel)) : null);
const text = (buf) => (buf === null ? null : buf.toString('latin1').replace(/\r\n/g, '\n'));
const put = (root, rel, buf) => {
  if (buf === null) { rmSync(join(root, rel), { force: true }); return; }
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), buf);
};

// What has to happen to the log and the evidence so the switch loses nothing. { moves: [{ rel, work, keep }] } or
// { clash: rel }. A file git carries by itself is not listed. The log only grows, so the longer of two logs where one
// begins with the other holds everything.
// `halfLines`: the lock lines a half-placed order added without a commit (ORD-0067); they are put back on the other
// branch's lock.
function carryPlan(root, target, aside, halfLines) {
  const moves = [];
  for (const rel of new Set([LOG, ...aside])) {
    const loose = aside.has(rel);
    const head = blob(root, 'HEAD', rel);
    const there = blob(root, target, rel);
    if (text(head) === text(there)) continue;
    const work = onDisk(root, rel);
    if (rel === LOCK_REL && halfLines) {
      let lock;
      try { lock = JSON.parse(there.toString('utf8')); } catch { return { clash: rel }; }
      const after = Buffer.from(`${JSON.stringify({ ...lock, files: { ...lock.files, ...halfLines } }, null, 2)}\n`, 'utf8');
      moves.push({ rel, work, head, loose, keep: true, after });
      continue;
    }
    const [w, t] = [text(work), text(there)];
    const log = rel === LOG && w !== null && t !== null;
    if (log && w !== t && w.startsWith(t)) moves.push({ rel, work, head, loose, keep: true });
    else if (!loose) continue; // committed as it is: git brings the other branch's copy, this one stays in its commits
    else if (w === t || (log && t.startsWith(w))) moves.push({ rel, work, head, loose, keep: false });
    else return { clash: rel };
  }
  return { moves };
}

// Switches the folder to the branch of the order. Null when there is nothing to switch (no such branch, or it is already
// checked out); { from, to } when it switched; a RuleError `code` (E_RUN_BRANCH, E_VERIFY_BRANCH) when it cannot.
export function switchToOrderBranch(root, id, code) {
  const branch = orderBranch(root, id);
  if (!branch) return null;
  const here = currentBranch(root);
  if (here === branch.name) return null;
  const from = here ?? `a detached HEAD (${(headCommit(root) ?? 'no commit').slice(0, 7)})`;
  const refuse = (why, step) => {
    throw Object.assign(new RuleError(code, `the branch expected is ${branch.name} (the branch of ${id}) and the one checked out is ${from}: ${why}. Step: ${step}. Nothing was recorded`), { expected: branch.name, current: from, why, step });
  };

  const others = ['HEAD'];
  const tracking = `refs/remotes/origin/${branch.name}`;
  if (!branch.remote && run(root, ['rev-parse', '--verify', '-q', tracking]).status === 0) others.push(tracking);
  for (const other of others) {
    const lacking = lines(run(root, ['log', '-n', '1', '--format=%H', `--grep=${trailerPattern(id)}`, other, '--not', branch.ref, '--']))[0];
    if (lacking) refuse(`${branch.name} lacks the commit ${lacking.slice(0, 7)} of the order`, `bring the commit ${lacking.slice(0, 7)} to ${branch.name}, then run the command again`);
  }

  const changed = changedPaths(root);
  if (changed === null) refuse('git status cannot be read', 'make git status work in the project folder, then run the command again');
  // ORD-0067 part 1 item 7: what a half-placed order left is not loose; it stays where it is.
  const loose = changed.filter((c) => c.rel === null || !(isAside(c.rel) || halfPlacedChange(root, c.rel)));
  if (loose.length) {
    refuse(`${loose.length} loose change(s): ${loose.slice(0, 6).map((c) => c.shown).join(', ')}${loose.length > 6 ? ', …' : ''}`, `commit each one on the branch it belongs to (or move it out of the folder yourself), switch with git switch ${branch.name}, then run the command again`);
  }
  const plan = carryPlan(root, branch.ref, new Set(changed.map((c) => c.rel)), halfLockLines(root));
  if (plan.clash) refuse(`${plan.clash} has changes here that the copy on ${branch.name} would overwrite`, `commit ${plan.clash} on ${from} or reconcile it with the copy on ${branch.name}, then run the command again`);

  // Loose files that git would not carry are set back to their committed form, and put back exactly if the switch fails.
  const setBack = plan.moves.filter((m) => m.loose);
  for (const m of setBack) {
    run(root, ['reset', '-q', 'HEAD', '--', `./${m.rel}`]);
    if (m.head === null) put(root, m.rel, null);
    else run(root, ['checkout', '-q', 'HEAD', '--', `./${m.rel}`]);
  }
  const switched = run(root, branch.remote ? ['switch', '-q', '--track', '-c', branch.name, branch.ref] : ['switch', '-q', branch.name]);
  if (switched.status !== 0) {
    for (const m of setBack) put(root, m.rel, m.work);
    refuse(`git could not switch (${String(switched.stderr ?? '').trim().split('\n')[0] || 'no message'})`, `run git switch ${branch.name} yourself, fix what git names, then run the command again`);
  }
  for (const m of plan.moves) if (m.keep) put(root, m.rel, m.after ?? m.work);
  return { from, to: branch.name };
}
