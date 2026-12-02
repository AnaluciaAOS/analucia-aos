// ORD-0055 part 2: the rules block, line by line. ONE list, kept with the locks. Each line of core/AGENTS.block.md has
// exactly one entry, found by `match` (a regular expression on the line). `kind` says why the line is there:
//   lock     enforced by a lock (`lock` names it)           library  enforced by a library check (`lock` names it)
//   repeats  says what another line already says            text     needed as text: nothing refuses it
// A line of the first three kinds leaves the block only after a replay (SPEC-0003 §1, ORD-0055): its case of
// tests/regressions/ runs twice, with the lock on (the failure is refused: the case passes) and with it off (the failure
// goes through: the case fails). `replay` names the case and the patch that turns the lock off in a copy of the plugin;
// `removed: true` marks the line that left. A line that stays carries `kept`, the reason: no case, or a lock that does
// not stop the whole line.
//
// `NAMES_A_LOCK`: what a lock already refuses, by name. A line of the block that names one of them stays only through an
// entry with `kept`; a new line that names one fails the test.
export const NAMES_A_LOCK = [
  { code: 'E_WORK_COMPLETE', pattern: /E_WORK_COMPLETE|STOP ≠ SUCCESS/ },
  { code: 'E_OWNER_DATA', pattern: /E_OWNER_DATA|`owner_data` files/ },
  { code: 'E_NO_ORDER_TRAILER', pattern: /E_NO_ORDER_TRAILER/ },
  { code: 'E_DIRECTOR_FILE_CHANGED', pattern: /E_DIRECTOR_FILE_CHANGED/ },
  { code: 'E_NO_ORDER', pattern: /E_NO_ORDER\b(?!_)/ },
  { code: 'E_OWNER_TTY', pattern: /Owner-only commands/ },
];

// The patches that turn a lock off in a COPY of the plugin (never in the plugin): [file, text to find, text to put].
export const LOCK_OFF = {
  E_WORK_COMPLETE: [['lib/lifecycle.mjs', "if (work === 'complete' && (outcome === 'blocked' || outcome === 'needs_decision')) {", "if (false) {"]],
  E_OWNER_DATA: [['lib/guards.mjs', 'if (owned.length) {', 'if (false) {']],
};

const REASON = {
  noCase: 'no case of tests/regressions/ reproduces a past failure of this line',
  partial: 'the lock refuses only part of what the line says',
  text: 'needed as text: nothing refuses it',
};

export const RULE_LINES = [
  // ----- header
  { match: /^## Analucia AOS — rules index/, kind: 'text', kept: REASON.text },
  { match: /^Specs win over this index/, kind: 'text', kept: REASON.text },
  { match: /^CLI: `node plugins/, kind: 'text', kept: REASON.text },
  // ----- roles
  { match: /^### Roles/, kind: 'text', kept: REASON.text },
  { match: /^- `owner` \(human\)/, kind: 'text', kept: REASON.text },
  { match: /^- A decision the owner approved/, kind: 'text', kept: REASON.text },
  { match: /^- `director` \(supervisor agent\)/, kind: 'lock', lock: 'E_EXECUTOR_LANE (an executor writes no draft)', kept: REASON.partial },
  { match: /^- `executor` \(coding agent/, kind: 'lock', lock: 'E_OWNER_TTY, hook on director files', kept: REASON.noCase },
  { match: /^- `system`: `aos verify`/, kind: 'repeats', lock: 'the executor loop below', kept: REASON.noCase },
  // ----- no order file, no work
  { match: /^### No order file, no work/, kind: 'text', kept: REASON.text },
  { match: /^- Work only on `\.analucia\/orders/, kind: 'lock', lock: 'E_NO_ORDER at `aos run start`', kept: REASON.noCase },
  { match: /^- An order is a definition, never state/, kind: 'text', kept: REASON.text },
  { match: /^- To propose an order, read/, kind: 'lock', lock: 'E_EXECUTOR_LANE (OBS-218)', kept: REASON.partial },
  { match: /^- With a `project_code`/, kind: 'library', lock: 'prefixProblem (lib/ids.mjs)', kept: 'the case obs-147 tests the ID format, not the check that refuses a wrong prefix' },
  { match: /^- In an adopted project/, kind: 'library', lock: 'aos docs check', kept: REASON.noCase },
  { match: /^- With no instruction, or told only to continue/, kind: 'text', kept: REASON.text },
  // ----- executor loop
  { match: /^### Executor loop/, kind: 'text', kept: REASON.text },
  { match: /^1\. `aos run start/, kind: 'text', kept: REASON.text },
  { match: /^2\. Work\. Read the order/, kind: 'text', kept: REASON.text },
  { match: /^3\. Evidence:/, kind: 'text', kept: REASON.text },
  { match: /^4\. `aos run finish/, kind: 'text', kept: REASON.text },
  { match: /^ {3}done → delivered/, kind: 'text', kept: REASON.text },
  { match: /^5\. Stop\. Then/, kind: 'text', kept: REASON.text },
  { match: /^- To stop an order on purpose/, kind: 'lock', lock: 'E_TRANSITION (resume-order needs a reason, OBS-213)', kept: REASON.partial },
  { match: /^- Owner-only commands/, kind: 'lock', lock: 'E_OWNER_TTY', kept: REASON.noCase },
  { match: /^- A document for the owner uses/, kind: 'lock', lock: 'E_REVIEW_DECISIONS (OBS-241), E_REVIEW_NOT_REQUESTED (OBS-240)', kept: REASON.partial },
  { match: /^- A director file looks wrong/, kind: 'text', kept: REASON.text },
  { match: /^- One session per order or per role/, kind: 'lock', lock: 'E_RUN_HAS_SESSION (OBS-258)', kept: REASON.partial },
  // ----- owner data and controls
  { match: /^### Owner data and controls/, kind: 'text', kept: REASON.text },
  { match: /^- A data file of the owner has one writer/, kind: 'text', kept: REASON.text },
  { match: /^- Versioned or not: quote `aos tracked/, kind: 'text', kept: REASON.text }, // the half of the owner_data line that no lock refuses
  { match: /^- An expected value says/, kind: 'text', kept: REASON.text },
  { match: /^- A control \(guard, check/, kind: 'text', kept: REASON.text },
  // ----- protected paths, halt, state, commits
  { match: /^### Never edit director files/, kind: 'text', kept: REASON.text },
  { match: /^`core\/\*\.md` ·/, kind: 'lock', lock: 'the PreToolUse hook', kept: REASON.noCase },
  { match: /^The PreToolUse hook blocks writes there/, kind: 'repeats', lock: 'the PreToolUse hook and aos verify', kept: REASON.noCase },
  { match: /^### Halt/, kind: 'text', kept: REASON.text },
  { match: /^`\.analucia\/HALT` exists/, kind: 'lock', lock: 'the PreToolUse hook (reads only)', kept: REASON.noCase },
  { match: /^The owner's STOP, ALTO/, kind: 'text', kept: REASON.text },
  { match: /^### Where state lives/, kind: 'text', kept: REASON.text },
  { match: /^- The only memory is/, kind: 'library', lock: 'aos verify-log (the hash chain)', kept: REASON.noCase },
  { match: /^- State is derived and never edited/, kind: 'text', kept: REASON.text },
  { match: /^### Commits and push/, kind: 'text', kept: REASON.text },
  { match: /^- Every commit that changes code/, kind: 'lock', lock: 'E_NO_ORDER_TRAILER (the push guard)', kept: REASON.noCase },
  { match: /^- Push only through the `pre-push` guard/, kind: 'lock', lock: 'the push guard, git timeout', kept: REASON.partial },
  // ----- detail on demand
  { match: /^### Detail on demand/, kind: 'text', kept: REASON.text },
  { match: /^- RULES-DETAIL "/, kind: 'text', kept: REASON.text },
  { match: /^### Docs for this plugin version/, kind: 'text', kept: REASON.text },
  { match: /^Read `plugins\/analucia\/docs\/INDEX\.md`/, kind: 'text', kept: REASON.text },
];

// The lines that left the block, each with its lock, its case and the patch that turns its lock off. They stay explained in RULES-DETAIL.
export const REMOVED_LINES = [
  { text: "- STOP ≠ SUCCESS: `blocked` is for something that prevents the work. When only the owner's review is missing, the outcome is `done`.", kind: 'lock', lock: 'E_WORK_COMPLETE (lib/lifecycle.mjs, `aos run finish`)', obs: 'OBS-166', replay: { case: 'obs-166.test.mjs', off: 'E_WORK_COMPLETE' }, detail: 'Outcome of a run' },
  { text: '- `owner_data` files (project.json) are the owner\'s: never write them. Versioned or not: quote `aos tracked <path>`.', kind: 'lock', lock: 'E_OWNER_DATA (the PreToolUse hook)', obs: 'OBS-136', stays: '- Versioned or not: quote `aos tracked <path>`.', replay: { case: 'obs-136.test.mjs', off: 'E_OWNER_DATA' }, detail: 'Owner data and facts of git' },
];
