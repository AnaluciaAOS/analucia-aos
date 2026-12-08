// ORD-0067 part 1 (OBS-279, OBS-287): a placement whose process was killed. Half placed = an order file listed in
// .analucia/director.lock with no event of that ID in the log, whether the file is still there or only its lock line is
// left. ONE definition, ONE withdrawal (FIRMAR after the typed word, and `aos placement withdraw`), and what the two
// locks (run finish, the branch switch) read to leave those files alone. Nothing is deleted and nothing is committed here.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { aosCommand } from './cli.mjs';
import { LOCK_REL, readLock } from './lock.mjs';
import { appendEvent, logPath, timestampFor } from './log.mjs';
import { RuleError } from './state.mjs';
import { ORDER_ID_RE } from './enums.mjs';

export const HALF_REL = '.analucia/views/half-placed';
export const orderFilesOf = (id) => [`.analucia/orders/${id}.md`, `.analucia/verify/${id}.json`, `.analucia/rollback/${id}.md`];
const ORDER_FILE = /^\.analucia\/orders\/([^/]+)\.md$/;

// The IDs the log speaks of, as subjects; null when the log cannot be read (then nothing is judged half placed).
function logSubjects(root) {
  try {
    return new Set(readFileSync(logPath(root), 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l).subject).filter(Boolean));
  } catch {
    return null;
  }
}

const lockedOrderIds = (files) => Object.keys(files ?? {}).map((p) => ORDER_FILE.exec(p)?.[1]).filter((id) => id && ORDER_ID_RE.test(id));

// [ID] of the half-placed orders, by number.
export function halfPlaced(root) {
  let lock;
  try { lock = readLock(root); } catch { return []; }
  const ids = lockedOrderIds(lock?.files);
  if (!ids.length) return [];
  const known = logSubjects(root);
  return known ? ids.filter((id) => !known.has(id)).sort() : [];
}

// The order, verify and rollback paths of the half-placed orders (there or not).
export const halfPlacedPaths = (root) => new Set(halfPlaced(root).flatMap(orderFilesOf));

const git = (root, args) => spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', timeout: 60000, maxBuffer: 64 * 1024 * 1024 });
const parseLock = (text) => { try { return JSON.parse(text); } catch { return null; } };

// The lines the working lock adds to the one of HEAD, when they are all of half-placed orders and nothing else differs
// (the date aside): { path: hash }. Null when the lock differs in anything else, or not at all.
export function halfLockLines(root) {
  const half = halfPlacedPaths(root);
  if (!half.size) return null;
  const head = git(root, ['show', `HEAD:./${LOCK_REL}`]);
  const before = head.status === 0 ? parseLock(head.stdout) : { files: {} };
  let now;
  try { now = readLock(root); } catch { return null; }
  if (!before || !now) return null;
  const added = {};
  for (const [p, h] of Object.entries(now.files ?? {})) {
    if (before.files?.[p] === h) continue;
    if (!half.has(p) || before.files?.[p] !== undefined) return null;
    added[p] = h;
  }
  if (Object.keys(before.files ?? {}).some((p) => now.files?.[p] === undefined)) return null;
  const rest = (l) => JSON.stringify(Object.entries(l).filter(([k]) => k !== 'files' && k !== 'date').sort());
  if (head.status === 0 && rest(before) !== rest(now)) return null;
  return Object.keys(added).length ? added : null;
}

// True when a changed path is only what a half-placed order left: the locks do not count it as loose.
export function halfPlacedChange(root, rel) {
  if (rel === LOCK_REL) return halfLockLines(root) !== null;
  return halfPlacedPaths(root).has(rel);
}

// What a lock refusal adds for the missing files it names that belong to a half-placed order ('' when none does).
export function halfPlacedHint(root, paths) {
  const ids = halfPlaced(root).filter((id) => orderFilesOf(id).some((f) => paths.includes(f)));
  return ids.map((id) => ` ${id} is half placed (its placement was cut and the log has no event of it): the director withdraws it with ${aosCommand()} placement withdraw ${id} --reason "<why>", or the owner at the next FIRMAR with the word CONFIRM.`).join('');
}

// Takes one half-placed order back: the files that exist are moved under .analucia/views/half-placed/<ID>/, its lock
// lines are removed and one operation.logged records it (so its number is not given again). Its evidence stays.
export function withdrawPlacement(root, id, { reason, actor = 'director', agent, now = new Date() } = {}) {
  const why = String(reason ?? '').trim();
  if (!why) throw new RuleError('E_MISSING_FIELD', `withdrawing ${id} needs --reason "<why>"`);
  const known = logSubjects(root);
  if (!known) throw new RuleError('E_FILE_MISSING', '.analucia/events.jsonl cannot be read: nothing is withdrawn without the log');
  if (known.has(id)) throw new RuleError('E_RECORD_EXISTS', `${id} has an event in the log, so it is not half placed: nothing was withdrawn`);
  if (!halfPlaced(root).includes(id)) throw new RuleError('E_NO_ORDER', `${id} is not half placed: .analucia/director.lock lists no order file of it. Nothing was withdrawn`);
  const lock = readLock(root);
  const moved = [];
  for (const rel of orderFilesOf(id)) {
    if (!existsSync(join(root, rel))) continue;
    // orders/, verify/ and rollback/ keep their folder: two of the files share a name. An earlier copy is never overwritten.
    let to = `${HALF_REL}/${id}/${rel.slice('.analucia/'.length)}`;
    for (let n = 2; existsSync(join(root, to)); n += 1) to = `${HALF_REL}/${id}/${n}/${rel.slice('.analucia/'.length)}`;
    mkdirSync(dirname(join(root, to)), { recursive: true });
    renameSync(join(root, rel), join(root, to));
    moved.push({ from: rel, to });
  }
  const unlocked = orderFilesOf(id).filter((rel) => lock.files?.[rel] !== undefined);
  for (const rel of unlocked) delete lock.files[rel];
  lock.date = timestampFor(root, now).slice(0, 10);
  writeFileSync(join(root, LOCK_REL), `${JSON.stringify(lock, null, 2)}\n`);
  appendEvent(root, { type: 'operation.logged', actor, subject: id, agent, payload: { operation: 'placement.withdrawn', id, reason: why, moved, unlocked } }, { now });
  return { id, moved, unlocked };
}
