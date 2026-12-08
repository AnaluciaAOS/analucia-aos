// Sessions named by their role (ORD-0041 part 3). A hook of a plugin can set the title of a session: its output
// `hookSpecificOutput.sessionTitle` on SessionStart and on UserPromptSubmit has the effect of /rename (read in the
// hooks reference and tried on Claude Code 2.1.277 in a scratch configuration). The name comes from the role the
// session declared and from the project: DIRECTOR <project code or folder name> (ORD-0043 part 10: one director per
// project, and the name says which), or EJECUTOR <project code or folder name>. A name a person gave
// is never replaced. DT <topic>, the session of an outside advisor, is named by hand: it is not a role of the plugin.
import { basename, resolve } from 'node:path';
import { projectCode } from './ids.mjs';
import { readLog } from './log.mjs';

export const DIRECTOR_NAME = 'DIRECTOR'; // the first word; alone, it is the name of before ORD-0043 part 10
export const EXECUTOR_PREFIX = 'EJECUTOR';

// True when the session declared the role director under this session id (its latest declaration decides).
export function declaredDirector(root, session, events) {
  if (!session) return false;
  let list = events;
  if (!list) {
    try { list = readLog(root).events; } catch { return false; }
  }
  const mine = list.filter((e) => e.type === 'role.declared' && e.agent?.session === session);
  return mine.at(-1)?.payload?.role === 'director';
}

// ORD-0068 part 1 (OBS-277): the current director of a project is the session of the latest `role.declared director`.
// { session, since, index } or null.
export function currentDirector(events) {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const e = events[i];
    if (e.type === 'role.declared' && e.payload?.role === 'director' && e.agent?.session) return { session: e.agent.session, since: e.ts, index: i };
  }
  return null;
}

const eventsOf = (events, session) => events.filter((e) => e.agent?.session === session || e.payload?.session === session);

// The other sessions that declared director, still are directors and have not ended, each with its start.
export function olderDirectors(events, session) {
  const declared = [...new Set(events.filter((e) => e.type === 'role.declared' && e.payload?.role === 'director' && e.agent?.session).map((e) => e.agent.session))];
  return declared.filter((s) => s !== session && declaredDirector(null, s, events)).flatMap((s) => {
    const mine = eventsOf(events, s);
    const last = mine.filter((e) => e.type === 'session.start' || e.type === 'session.end').at(-1);
    if (last?.type === 'session.end') return [];
    return [{ session: s, started: (mine.find((e) => e.type === 'session.start') ?? mine[0]).ts }];
  });
}

// The current director, when `session` declared director and was replaced and has not been told since; else null.
export function replacementToTell(events, session) {
  if (!session || !declaredDirector(null, session, events)) return null;
  const current = currentDirector(events);
  if (!current || current.session === session) return null;
  let own = -1;
  events.forEach((e, i) => { if (e.type === 'role.declared' && e.agent?.session === session) own = i; });
  const told = events.slice(own + 1).some((e) => e.type === 'operation.logged' && e.payload?.operation === 'director.replaced' && e.payload.session === session);
  return told ? null : current;
}

// ORD-0068 part 1 item 2 (OBS-282, OBS-281): the card of a role, from the catalog `t`; `cmd` is the next-step command.
export const CARD_ROLES = ['director', 'executor', 'advisor'];
export const roleCard = (t, role, cmd) => (CARD_ROLES.includes(role)
  ? [t(`role.card.${role}.does`), t(`role.card.${role}.never`), t('role.card.next', { cmd }), t('role.launchers')]
  : []);

// The name of a session of this project.
const projectName = (root) => projectCode(root) ?? basename(resolve(root));
export const executorName = (root) => `${EXECUTOR_PREFIX} ${projectName(root)}`;
export const directorName = (root) => `${DIRECTOR_NAME} ${projectName(root)}`;
// ORD-0050 part 7 item 3 (OBS-234): a session that declared no role is "<project> (sin rol)" until it does.
export const noRoleName = (root) => `${projectName(root)} (sin rol)`;

// The role the session declared last, 'director', 'executor' or null.
export function declaredRole(root, session, events) {
  if (!session) return null;
  let list = events;
  if (!list) {
    try { list = readLog(root).events; } catch { return null; }
  }
  return list.filter((e) => e.type === 'role.declared' && e.agent?.session === session).at(-1)?.payload?.role ?? null;
}

// "<ID> run <N>": the run this session started, flat (every run is a session of its own, with the name the dispatcher prints).
export function runNameOf(events, session) {
  if (!session) return null;
  const e = [...events].reverse().find((x) => x.type === 'run.started' && x.subject && x.agent?.session === session);
  return e ? `${e.subject} run ${e.payload?.run ?? '?'}` : null;
}

export function sessionName(root, session, events) {
  let list = events;
  if (!list) {
    try { list = readLog(root).events; } catch { list = []; }
  }
  const role = declaredRole(root, session, list);
  if (role === 'director') return directorName(root);
  const run = runNameOf(list, session);
  if (run) return run;
  return role === 'executor' ? executorName(root) : noRoleName(root);
}

// A title this plugin gave (so it may replace it when the role changes).
// Only the names this project produces (and the bare DIRECTOR of before): any other title, even one that starts
// the same way, is a person's or another project's.
export const isOwnName = (root, title) => title === DIRECTOR_NAME || title === directorName(root) || title === executorName(root) || title === noRoleName(root);

// What the hook answers: the title to set, or null when the session already has it or a person named it.
export function titleToSet(root, wanted, current) {
  if (!current) return wanted;
  if (current === wanted) return null;
  // A session named DIRECTOR stays so: a resumed session may come back under another id, with no declaration of its
  // own, and must not be renamed back to an executor (seen in the trial of ORD-0041 part 3).
  if (current === directorName(root)) return null;
  // The bare name of before becomes the name with the project; it is never renamed back to an executor either.
  if (current === DIRECTOR_NAME) return wanted === directorName(root) ? wanted : null;
  return isOwnName(root, current) ? wanted : null;
}

// The hook output for one hook input, or null (print nothing).
export function sessionNameOutput(root, input = {}) {
  const session = typeof input.session_id === 'string' ? input.session_id : null;
  const set = titleToSet(root, sessionName(root, session), typeof input.session_title === 'string' ? input.session_title : '');
  if (!set) return null;
  return { hookSpecificOutput: { hookEventName: typeof input.hook_event_name === 'string' ? input.hook_event_name : 'SessionStart', sessionTitle: set } };
}
