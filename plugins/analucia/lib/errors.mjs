// Error registry (SPEC-0003 §2): every code the tools can emit -> { next, who }.
// next = one imperative sentence: what to do now. who = the role that must do it.
// Each code has a page: plugins/analucia/docs/errors/<CODE>.md (aos explain <CODE>).
import { renderCommands } from './cli.mjs';
import { papercutCommand } from './papercuts.mjs';

export const ERRORS = {
  E_ACCOUNT: { who: 'owner', next: 'Point the remote URL user and credential.https://github.com.username at the github_owner of .analucia/project.json, then push again.' },
  E_ACTOR_ENUM: { who: 'executor', next: 'Use one of the actors values from plugins/analucia/core/enums.json and write the event again with aos event append.' },
  E_ADOPT_UNAVAILABLE: { who: 'owner', next: 'Run aos adopt inside the git work tree of the project (it needs the repository and its history).' },
  E_ANSWER_VALUE: { who: 'owner', next: 'Fix the named answer to one of the allowed values (or write unknown to use the safe default) and run aos init again.' },
  E_ASK_KIND_ENUM: { who: 'director', next: 'Use one of the ask_kinds values from plugins/analucia/core/enums.json and write the event again with aos event append.' },
  E_ASK_TOO_LONG: { who: 'director', next: 'Shorten the question in the ask file to at most 600 characters and move details to refs.' },
  E_BACKUP: { who: 'executor', next: 'Read the git step named in the message, fix it (remote reachable, account, a git work tree), then run aos backup again.' },
  E_BLOCKED_NO_REF: { who: 'executor', next: 'Give the blocked transition a blocked_by value (an ask, order or decision ID, or a reason) and record it again.' },
  E_BUDGET: { who: 'director', next: 'Decide what happens to the order: withdraw it with aos order withdraw and issue a new order (an amendment never raises the budget); the executor stops.' },
  E_REPLACED: { who: 'director', next: 'Leave the withdrawn order alone and run the order named in the message, which completed or replaced it.' },
  E_VERIFY_FIX: { who: 'director', next: 'Correct only the command of one check, naming it exactly and keeping its expected exit; the message says what was refused.' },
  E_CHAIN: { who: 'director', next: 'Restore .analucia/events.jsonl from git and confirm with aos verify-log; nobody edits the log by hand.' },
  E_CODE_TAKEN: { who: 'owner', next: 'Choose another project code (2 to 5 capital letters) and answer the code question of aos init again; the message names the folder that already uses this one.' },
  E_COMMIT_AFTER_FINISH: { who: 'executor', next: 'Stop committing for that order: write what you found in the report as pending and tell the director, who opens a new run or a new order for it.' },
  E_COST_EFFECT_ENUM: { who: 'director', next: 'Set cost_effect to one or more of none, build, deploy, service, data (cost_effects in plugins/analucia/core/enums.json).' },
  E_DECISION_ENUM: { who: 'director', next: 'Use one of the admission_decisions values from plugins/analucia/core/enums.json and write the event again with aos event append.' },
  E_DENYLIST: { who: 'owner', next: 'Remove the listed lines from those commits (a history rewrite belongs to the owner), or restore the list file named by release_denylist in .analucia/project.json, then push again.' },
  E_DENYLIST_FILE: { who: 'director', next: 'Remove the listed lines from the order files named in the message (the order, its verify file, its rollback plan or its request file), or restore the list file named by release_denylist in .analucia/project.json; then lock and admit again.' },
  E_DIRECTOR_RUN: { who: 'director', next: 'Leave the run to an executor: the owner opens another session for it, and this session keeps writing drafts.' },
  E_DIRECTOR_FILE_CHANGED: { who: 'director', next: 'Restore the listed director files from git, or re-issue them and refresh .analucia/director.lock.' },
  E_DRAFT_ASSUMES: { who: 'director', next: 'Fix what the message names (the base, a file, a command or a service the draft assumes), then run aos drafts again.' },
  E_DUPLICATE_KEY: { who: 'director', next: 'Remove the repeated key from the front matter so each key appears once.' },
  E_EXECUTOR_LANE: { who: 'executor', next: 'Write with the Write or Edit tool only, and leave drafts to the director: report what you found in the report as pending.' },
  E_RUN_BACKGROUND: { who: 'executor', next: 'Stop each task the message names (TaskStop, CronDelete, or ScheduleWakeup with stop), then finish the run again.' },
  E_RUN_BRANCH: { who: 'executor', next: "Leave the folder as the message says (no loose change, the order's last commit on its branch), then finish the run again." },
  E_RUN_CLOSED: { who: 'executor', next: 'Write nothing: the next run opens from the director; answer with the one line the hook gave and let the turn end.' },
  E_RUN_HAS_SESSION: { who: 'executor', next: 'Go on in the session that holds the run (the message names it) and open no other session for it.' },
  E_RUN_UNPUSHED: { who: 'executor', next: 'Push the branch of the order to origin, then finish the run again.' },
  E_RUN_UNCOMMITTED: { who: 'executor', next: 'Commit what is left with the trailer of the order (or remove what is yours and not part of it), push, then finish the run again.' },
  E_REVIEW_NOT_REQUESTED: { who: 'executor', next: 'Request the review of each document for the owner that the order names with aos review request, then finish the run again.' },
  E_OUTCOME_MISMATCH: { who: 'executor', next: 'Make the last line of the report and the outcome of the run the same, then finish the run again.' },
  E_OWNER_COMMAND: { who: 'executor', next: 'Rewrite the text for the owner as what he decides or does with a click, naming the launcher the message gives, never a command to run, then run the command again.' },
  E_EVIDENCE_ENUM: { who: 'executor', next: 'Use one of the evidence_levels values from plugins/analucia/core/enums.json and write the event again with aos event append.' },
  E_FIELD_TYPE: { who: 'director', next: 'Change the value named in the message to the stated type (date YYYY-MM-DD, positive integer, inline list, object or string).' },
  E_FILE_MISSING: { who: 'executor', next: 'Create or point to the file named in the message; if it is a director file, finish the run with needs_decision.' },
  E_FILE_TYPE: { who: 'executor', next: 'Run aos validate on a project directory or on an order, verify file, director.lock, project.json or events.jsonl.' },
  E_FORM_CLASS: { who: 'director', next: 'Remove "class": "form" from the check named in the message: the tests, the log, the order files, the roles and the release guard are substance and are never waived.' },
  E_FRONT_MATTER: { who: 'director', next: 'Rewrite the order front matter as flat key: value lines between two --- lines.' },
  E_GREP_NON_ASCII: { who: 'director', next: 'Replace the grep check named in the message with aos text has <file> "<text>" (or aos text lacks), then run aos validate again.' },
  E_ID_FORMAT: { who: 'director', next: 'Use an ID of the right format: ORD-0000 or ORD-0000.A for orders, a 26-character ULID for events.' },
  E_ID_PREFIX: { who: 'director', next: 'Give the record the ID named in the message: new records carry the code of the project (aos ids prints the next free ID of each kind).' },
  E_ID_MISMATCH: { who: 'director', next: 'Make the id (or order) field equal the file name without its extension.' },
  E_JSON: { who: 'director', next: 'Fix the JSON syntax at the line named in the message (project.json, a verify file, the lock, or one event line).' },
  E_KIND_ENUM: { who: 'director', next: 'Set kind to one of the order_kinds in plugins/analucia/core/enums.json.' },
  E_LOG_BUSY: { who: 'executor', next: 'Run the same command again in a moment; if it still fails, check that no other aos command is running in this project and tell the director.' },
  E_LOG_NOT_REPAIRABLE: { who: 'director', next: 'Restore .analucia/events.jsonl from git and confirm with aos verify-log, because the repair only removes session lines that were not committed.' },
  E_MISSING_FIELD: { who: 'director', next: 'Add the required field named in the message and run aos validate again.' },
  E_MOVING_REF: { who: 'director', next: 'Replace the moving ref named in the message (HEAD, a branch or a remote ref) with a commit SHA or {order_commit} in the verify file, then run aos validate again.' },
  E_NOT_CONFIRMED: { who: 'owner', next: 'Run aos close again in your terminal and type CLOSE exactly to sign.' },
  E_NOT_LOCKED: { who: 'director', next: 'Add the order file and its sha256 (LF-normalized) to .analucia/director.lock, then run aos admit again.' },
  E_NO_ACCEPTANCE: { who: 'director', next: 'Add a ## Acceptance criteria section with at least one list item to the order.' },
  E_NO_DECISION: { who: 'director', next: 'Record the owner\'s words with aos decision record, copy the same text into the decision line, or send the idea to aos backlog add.' },
  E_RUN_NOT_OPEN: { who: 'executor', next: 'Start or take the run first (aos run start), or check the order with aos next; only an open run can wait for the owner.' },
  E_HANDOVER: { who: 'director', next: 'Run aos handover --notes <file> with what is in progress and why, then tell the owner to open a new session.' },
  E_LOOSE_FILE: { who: 'director', next: 'Delete the loose numbered file; a draft is named by its topic.' },
  E_NO_ORDER: { who: 'director', next: 'Write the order file .analucia/orders/ORD-NNNN.md; the executor does no work without it.' },
  E_NO_ORDER_PLACED: { who: 'executor', next: 'Commit the order file .analucia/orders/ORD-NNNN.md (the owner places it with aos sign), then run the check again.' },
  E_NO_ORDER_COMMIT: { who: 'executor', next: 'Commit with the trailer Analucia-Order: ORD-NNNN of the order, then ask for verify.' },
  E_NO_ORDER_TRAILER: { who: 'executor', next: 'Amend the listed commit so its message ends with the trailer Analucia-Order: ORD-NNNN of the order you are running, then push again.' },
  E_NOT_LIBRARY_CHECK: { who: 'director', next: 'Replace each check the message names by a library check (aos check --list) or the project test command, then run aos drafts again.' },
  E_DENIED_COMMAND: { who: 'director', next: 'Rewrite the order so it asks for the allowed way the message names instead of the command the permission profile denies, then run aos drafts again.' },
  E_ORDER_LINT: { who: 'director', next: 'Fix what the message names (a part without its check, the table "If this fails, do this", or a preflight check on a state a part changes), then run aos drafts again.' },
  E_ORDER_MULTI_RUN: { who: 'director', next: 'Split the scope into two separate orders, each one run, and take out of the draft every plan per run and every spare run; then run aos drafts again.' },
  E_NO_ROLLBACK: { who: 'director', next: 'Write the rollback plan .analucia/rollback/ORD-NNNN.md, name it in the order rollback key and list it in director.lock.' },
  E_OUTCOME_ENUM: { who: 'executor', next: 'Use one of the run_outcomes values from plugins/analucia/core/enums.json and write the event again with aos event append.' },
  E_OWNER_DATA: { who: 'executor', next: 'Do not write the file: tell the owner what should change in it and why; only the owner writes the files listed in owner_data.' },
  E_OWNER_TTY: { who: 'owner', next: 'Run the command yourself in your own interactive terminal; agents stop here.' },
  E_PAUSED_NO_REASON: { who: 'executor', next: 'Record the pause again with a reason in the payload.' },
  E_POLICY_ENUM: { who: 'owner', next: 'Set deploy.policy in .analucia/project.json to one of the deploy_policies (batch or continuous).' },
  E_PREFLIGHT_FAILED: { who: 'director', next: 'Put in place what the failing preflight checks name (a tool, a file, the test baseline), or correct the check in a new draft, then run aos preflight again; no attempt was consumed.' },
  E_PREV_FORMAT: { who: 'director', next: 'Restore .analucia/events.jsonl from git; prev values are written only by aos.' },
  E_PUSH_LOG_BROKEN: { who: 'director', next: 'Restore .analucia/events.jsonl of the folder the message names from git and confirm with aos verify-log; nobody edits the log by hand, then push again.' },
  E_PUSH_LOG_MISSING: { who: 'director', next: 'Restore .analucia/events.jsonl in the main folder of the repository from git, then push again from your folder.' },
  E_PUSH_REFS: { who: 'executor', next: 'Fetch the remote so git knows the commits it names, then push again; if it persists tell the director.' },
  E_PROTECTED_PUSH: { who: 'executor', next: 'Push the branch of your order instead; only the owner brings work to a protected branch, with the step to main of aos sign, at their own terminal.' },
  E_RECORD_EXISTS: { who: 'director', next: 'Use a new record ID; IDs are never created twice or reused.' },
  E_REF_FORMAT: { who: 'director', next: 'Replace the reference with a valid record ID (ORD-0000, DEC-0000, SPEC-0000, OBS-0000, AMD-0000, ASK-0000).' },
  E_REPORT_LINES: { who: 'executor', next: 'Write the listed lines in the report in their exact form, check with aos report check, then finish the run again.' },
  E_REVIEW_DECISION: { who: 'owner', next: 'Type approve, comment or reject (comment and reject need a note) for a document that is waiting, in aos sign.' },
  E_REVIEW_DECISIONS: { who: 'executor', next: 'Write the document with the template plugins/analucia/templates/owner-review-doc.md so that it ends with the section named in the message, then run aos review request again.' },
  E_REVIEW_PATH: { who: 'executor', next: 'Register a document that lives inside the project, with a path relative to its root, then run aos review request again.' },
  E_RISK_CLOSE: { who: 'owner', next: 'Close this order yourself from your own terminal with aos close ORD-NNNN; only risk: low orders may be closed with --as director.' },
  E_RISK_ENUM: { who: 'director', next: 'Set risk in the order to low, medium or high (risk_levels in plugins/analucia/core/enums.json).' },
  E_SECRET_PASTED: { who: 'director', next: 'Take the text that asks the owner for a key, token, password or secret out of the draft, then run aos drafts again.' },
  E_ROLES: { who: 'director', next: 'Run aos agents-md sync and keep CLAUDE.md to the line @AGENTS.md, with director instructions moved to the director entrypoint.' },
  E_SECRET: { who: 'owner', next: 'Remove the secret from the listed commit and file, rotate it at its provider, then push again.' },
  E_SECRET_IN_URL: { who: 'owner', next: 'Remove the credential from the remote URL with git remote set-url, rotate it, then push again.' },
  E_SHEET_VALUE: { who: 'owner', next: 'Fix the listed cells in the owner sheet (or export a fresh one with aos ceo export) and run aos ceo import again.' },
  E_SPEC_VERSION: { who: 'director', next: 'Change the version: line of the core spec named in the message (and its version_approved when the owner approves it) so it differs from the one on main, then run aos validate again.' },
  E_STATE_ENUM: { who: 'executor', next: 'Use one of the order_states values from plugins/analucia/core/enums.json and write the event again with aos event append.' },
  E_STATE_IN_DEFINITION: { who: 'director', next: 'Remove the state key from the order file; state is derived from the event log.' },
  E_SUPERSEDED_NO_REF: { who: 'director', next: 'Record the transition to superseded with payload.superseded_by set to the replacing record ID.' },
  E_TRANSITION: { who: 'executor', next: 'Read the order state with aos history ORD-NNNN and use the command or transition allowed from that state.' },
  E_TS_FORMAT: { who: 'director', next: 'Restore .analucia/events.jsonl from git; timestamps are set by aos.' },
  E_TYPE_ENUM: { who: 'executor', next: 'Use one of the event_types values from plugins/analucia/core/enums.json and write the event again with aos event append.' },
  E_UNKNOWN_CODE: { who: 'executor', next: 'Run aos explain with one of the close matches it listed.' },
  E_UNKNOWN_KEY: { who: 'director', next: 'Remove the key named in the message or rename it to an allowed key.' },
  E_VERIFY_BRANCH: { who: 'director', next: "Take the step the message names (a folder with no loose change, or the missing commit on the order's branch), then run aos verify again." },
  E_VERIFY_FAILED: { who: 'director', next: 'Read the verify evidence file and send the order back for rework or amend it; the order stays delivered.' },
  E_WIP_LIMIT: { who: 'executor', next: 'Finish the active order first with aos run finish, or wait; only the owner raises wip_limit.' },
  E_OTHER_PROJECT: { who: 'director', next: 'Open a session in the project that owns the file and write it there: one director per project.' },
  E_SCRATCH_REMAINS: { who: 'executor', next: 'Stop the listed processes and delete the listed folders, check with aos scratch check, then finish the run again.' },
  E_WORK_COMPLETE: { who: 'executor', next: 'Finish the run with --outcome done; ask for the owner\'s review with aos review request, which he decides at the signature.' },
  E_WORKFLOW_ENUM: { who: 'director', next: 'Remove the workflow key or set it to qrspi, then refresh director.lock.' },
  E_WRONG_PLACE: { who: 'owner', next: 'Open the window of the project the command was written for (its launcher, or the terminal of that project) and run it there.' },
};

const UNREGISTERED = { who: 'director', next: 'Add this code to plugins/analucia/lib/errors.mjs and write its page.' };

// The next step as printed: "aos <command>" and plugin paths become what exists on this machine (ORD-0029 B).
export const renderedNext = (code) => renderCommands((ERRORS[code] ?? UNREGISTERED).next);

// The second line of every printed error.
export function nextLine(code) {
  const e = ERRORS[code] ?? UNREGISTERED;
  return `  next (${e.who}): ${renderedNext(code)} — see docs/errors/${code}.md`;
}

// First line unchanged, plus the next line.
// ORD-0051 part 6 item 5: every refusal ends with the ready-made papercut command for it (used without a rule line).
export function withNext(firstLine, code) {
  const { head, tail } = papercutCommand(firstLine, code);
  return `${firstLine}\n${nextLine(code)}\n  papercut: ${renderCommands(head)}${tail}`;
}
