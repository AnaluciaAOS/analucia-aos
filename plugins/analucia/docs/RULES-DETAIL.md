# Rules detail — read on demand

The always-loaded rules block of `AGENTS.md` is kept at or under 8192 bytes (SPEC-0003 §1). The detail of the topics below lives here; the block keeps one pointer line for each, written `RULES-DETAIL "<heading>"`. Read a section when your work touches its topic. The specs win over this page, as they win over the block.

## Contributor

- `contributor` (third-party human): delivers on a branch for review; never merges to a protected branch, never closes.
- The other roles (`owner`, `director`, `executor`, `system`) are in the rules block.

## Orders without pins

- `aos admit` (director) pins the plugin and spec versions; the order follows them until it closes.
- Orders without pins (ORD-0001..0007) follow SPEC-0002.
- The risk levels, the rollback plan and who may close apply to orders admitted with SPEC-0003 pins.

## Risk and versions

Orders admitted with SPEC-0003 pins.

- `risk`: low | medium | high. high → `run start` needs `.analucia/rollback/ORD-NNNN.md` in director.lock (`E_NO_ROLLBACK`) and `aos verify` runs every check once; a check that fails is run again, once, and its second result counts (the evidence marks a check that passed on the second run; ORD-0043 part 17). Only low may be closed by the director (`aos close --as director`).
- `aos admit` (director) pins the plugin and spec versions; the order follows them until it closes.

## Copies of real data

- A copy of real data: record it (`aos scratch add ORD-NNNN --path <folder> [--pid <n>]`), delete only what the order names, and leave none before `done` (`aos scratch check ORD-NNNN`).

## Outcome of a run (removed from the rules block by ORD-0055 part 2)

- STOP ≠ SUCCESS: `blocked` is for something that prevents the work. When only the owner's review is missing, the outcome is `done`. A report that says `Work: complete` cannot end as `blocked` or `needs_decision`: `aos run finish` refuses it (`E_WORK_COMPLETE`, OBS-166) and says to finish with `--outcome done`.
- **Who opens the first card (ORD-0057 part 1, OBS-255).** Only a Claude session can open a card. After PLACE with no run open nobody is running that could propose it, so the director's session does: `aos dispatch` says "La tarjeta de la corrida 1 de <ID> la abre el director" with the brief command; a session declared director hears "<ID> está en cola y no tiene tarjeta: ábrela ahora" first in its start summary and in every prompt, and its Stop hook refuses once (with the order and `aos dispatch --brief`) while an order is queued with no run open and no `run.proposed`; a proposed card clears it. One function (`cardMissing`, `lib/first-run.mjs`) feeds `aos next`, the start summary, the prompt and the Stop hook. **The limit:** with no director session open nothing opens the card; `aos next` and FIRMAR say so in one line (open the director session first).
- The files of `owner_data` and the lock that refuses a write to them (`E_OWNER_DATA`, OBS-136) are described under "Owner data and facts of git".

## Derived state

- State is derived: `aos derive` → `.analucia/views/` (never edited); `aos history ORD-NNNN` queries one record.
- `AGENTS.md` and `CLAUDE.md` hold rules only, never state; `CLAUDE.md` is `@AGENTS.md`.

## Cost

- `aos cost record` / `aos cost status`: alerts at 50/80/100% inform the owner and never stop work.
- `aos cost record --usd <n> --source "<text>" [--order ORD-NNNN] [--month YYYY-MM]` is the director's (or the owner's); `aos cost status [--month YYYY-MM]` is for any role: budget, spend, percent, alerts and cost per closed order.

## Push guard and permission profile

- Push only through the `pre-push` guard (`aos check-push`): the remote URL user and the credential user must equal `github_owner` in `.analucia/project.json`; no credential in the URL (`E_SECRET_IN_URL`), no secret in added lines (`E_SECRET`). Never print or type a secret.
- Every commit that changes code carries the trailer of its order; without it the guard refuses the push (`E_NO_ORDER_TRAILER`). A commit made after `aos run finish` is refused too (`E_COMMIT_AFTER_FINISH`).
- Second lock: inside an agent session `aos check-push` refuses a protected branch as destination (`E_PROTECTED_PUSH`); the owner's own pushes from `aos sign` are not affected.
- `aos install-git-hooks` installs the guard; each error code has its page (`aos explain <CODE>`).
- No git command waits for ever (OBS-192): `aos install-git-hooks` also writes, in the repository's own configuration, `credential.interactive=false`, `credential.guiPrompt=false` and a low-speed limit, so git fails at once instead of waiting for a typed password or an account window; the plugin's own network calls (the step to main, the backup) and the guard's git calls have a time limit of two minutes and never prompt. A git command of an executor that does not end in two minutes is stopped, and the run finishes `blocked` naming that command; ESTADO shows it to the owner.
- One trailer rule: `aos trailer check <ID> --from <commit>` judges the commits of an order with the function the guard uses; a verify file runs it instead of a check written by hand.
- Every preflight (`aos preflight`, `aos admit`, `aos run start`) checks the guard itself (`push guard installed`): the `pre-push` hook is where git looks for it, calls `aos check-push` and names no plugin version. `aos install-git-hooks` fixes it.
- `.claude/settings.json` (`aos permissions write`; `--local` writes `.claude/settings.local.json` instead; `--permissions-only` leaves the plugin keys alone) carries the permission profile of ORD-0044 part 7 (OBS-193): allow every shell command (`Bash`, `PowerShell`) and every edit and write (`Edit`, `Write`); deny, and nothing else: force pushes in every form, a push to a protected branch (`protected_branches` of `project.json`; `main` and `master` when absent; by name, `HEAD:main`, refspec), `git reset --hard`, mass deletes (`rm -rf`, `rm -r`, `Remove-Item -Recurse`, `del /s`, `rmdir /s`), reading `.env`, `.env.*`, `*.pem`, `*.key` (also through `cat`, `type`, `Get-Content`), and writing to a real database (`psql`, `pg_restore`, `mysql` and the migrate or push commands of the ORMs). The ask list is empty: nothing asks. Deny wins over allow (Claude Code permissions documentation: "Rules are evaluated in order: deny, then ask, then allow. The first match in that order determines the outcome"). The deny list is one constant in `lib/permissions.mjs`, tested by `permissions-profile.test.mjs`. `aos permissions apply` (the PERMISOS button) is owner-only (`E_OWNER_TTY`): it shows what changes, asks for a typed word and then calls `aos permissions write`; an executor or the dispatcher never runs it (AMD-0026).
- The executor never waits for an approval: a denied command is not retried or worked around. It does the work another allowed way, or, when the work needs the command, finishes the run `blocked` naming it.

- Sessions are locked in the code (ORD-0050 part 7). The prompt hook reads the context figures of the transcript (`handover_at` in `project.json`, default 70 %): a director is told once to run `aos handover --notes <file>` (the state from the tool, then the notes); from 15 points above, its write in `.analucia/drafts/` is refused (`E_HANDOVER`) until this session's handover exists; an executor with a run open is asked once for `aos run handoff ORD-NNNN --next "…"`. A director declaration prints the unread handover. A session is named only from what it declared (`DIRECTOR <p>`, `EJECUTOR <p>`, `<ID> run <N>`, else `<p> (sin rol)`); `aos run start` and `aos run take` declare the executor. `aos sessions --stale` lists what the owner may archive. `aos run wait <ID> --for "<step>"` marks the open run as waiting for the owner (the Stop hook lets the turn end, ESTADO and FIRMAR show it, no run is proposed, `wip_limit` ignores it); `aos run continue <ID>` ends it. The Stop hook never says the same message twice in a row in a session.
- Orders come only from the owner's recorded words (ORD-0050 part 2): `aos drafts` and every placement refuse a draft whose `decision:` line equals no decision recorded for it (`E_NO_DECISION`, the same matcher the dispatcher uses); an idea that is not a decision goes to `aos backlog add "<idea>"`. `aos amend <ID> --text <file> --decision "<words>"` writes the amendment with its `## Budget` computed (parts left from the latest report, attempts left, runs needed at four parts a run) and its request list, lists it in `director.lock` and records `record.amended`; with `--deviation "<what differs>"` it waits in the drafts folder until the owner types CONFIRM in FIRMAR. A draft with `depends_on` carries `depends_why` (the preflight prints it); one of more than six parts carries `One deliverable: <why>`. A `risk: high` draft carries `draft-<topic>.rollback.md`; the owner's typed word copies it to `.analucia/rollback/<ID>.md` and lists it in the lock with the order and the verify file, all or nothing. Every command that takes an order ID takes `draft-<topic>`: the draft is read with `{id}` replaced in memory, its preflight evidence stays under `.analucia/drafts/.preflight/<topic>/` and moves to the order's evidence folder (`preflight-draft-NN.txt`) when it is placed; a numbered verify file with no order file in the drafts folder is `E_LOOSE_FILE`.
- The executor's lane is locked in the code (ORD-0050 part 1), not in the rules block. The hook refuses, for a session declared executor, a write in `.analucia/drafts/` and a shell command that writes a project file with `sed -i`, a redirection of `echo`, `cat` or `printf`, or a here-doc (`E_EXECUTOR_LANE`: use Write or Edit; a scratch folder outside the project is free). `aos run finish` runs one function (`lib/executor-lane.mjs`, `finishLocks`) that refuses, naming the one thing to do and recording nothing (no attempt consumed): an outcome that differs from the last line `OUTCOME:` of the report (`E_OUTCOME_MISMATCH`), a command for the owner in `## Para el dueño` (`E_OWNER_COMMAND`, also in `aos report check`), a file left uncommitted (`E_RUN_UNCOMMITTED`), with `done` commits not pushed (`E_RUN_UNPUSHED`), a document for the owner that the order names (`owner_review` in its verify file, or a line "aos review request <path>") that fails the review format (`E_REVIEW_DECISIONS`, the function of `aos review request`) or, with `done`, was never requested (`E_REVIEW_NOT_REQUESTED`). After `run finish` an executor still commits nothing: what it finds goes to the report as pending (the push guard refuses such a commit, `E_COMMIT_AFTER_FINISH`).

## The STOP of the owner

- The owner's instruction to stop or to go on is obeyed at once. On a stop the agent ends what it is doing, starts nothing new and says in one line what is left open; an agent that cannot do what the owner asks says why in one line and stops, and does not go on with its own plan.
- A prompt that is only `STOP`, `ALTO`, `DETENER` or `PARA` (any case, with or without punctuation or spaces around it: `para.`, `¡Alto!`, `DETENER!!`) writes the halt of the project through the same function as `aos halt`, with the reason "the owner said <word> in the session <name>". Every session then only reads; only the owner resumes, with REANUDAR (`aos resume`, at a terminal).
- A longer prompt that starts with one of those words and says more (`para qué sirve…`, `alto el fuego en la prueba`) is not a stop: no halt, no record, no line of context. `AVANZA` follows the same rule: only a prompt that is just the word (punctuation allowed) is recorded (`operation.logged`: the word, the session, the time; never anything else) and the session gets one line: run `aos next` and do what it says, with no question unless there is a material technical risk.
- The first line of every session and `aos status` name the DETENER launcher and the stop word.

## Owner data and facts of git

- `owner_data` in `.analucia/project.json` lists the path patterns of the files only the owner writes (prices, costs, rates, control files). An agent never writes or deletes them (`E_OWNER_DATA`, from the PreToolUse hook): it tells the owner what should change and why. Reading stays free.
- Before stating that a file is or is not under version control, run `aos tracked <path>` and quote its line: under version control, ignored (by which rule of which file) or neither.

## Owner sheet and asks

SPEC-0004.

- The owner's channel is one spreadsheet (`aos ceo export`); only the owner imports it (`aos ceo import <file>`, own TTY, `CONFIRM`). Agents never edit it.
- Asks are director files (`.analucia/asks/ASK-NNNN.md`, `aos ask open`); only the owner resolves them, through the sheet.

## Click launchers

- `aos launchers install` (any role: it writes files only) puts the owner's click launchers in the project root: INICIAR (`aos init`), FIRMAR (`aos sign`), DETENER (`aos halt`), REANUDAR (`aos resume`), IMPORTAR (`aos ceo import`), REPARAR (`aos repair-log`), ACTUALIZAR (`aos update`), ESTADO (`aos status --owner`: reads only, any role), PERMISOS (`aos permissions apply`: owner only, a typed word; ORD-0046).
- One file per launcher: `.cmd` on Windows, `.sh` elsewhere (ORD-0046), so the owner sees one FIRMAR.
- `aos dispatch` (any role; no launcher): places and admits a draft of risk low or medium whose `decision:` equals a recorded decision of the owner, verifies delivered orders, and works out the next run (`--brief` prints its name, model, effort and brief; `--brief --draft <topic>` the card of run 1 of a draft the owner still has to place, so that after PLACE only his click waits, ORD-0055). It opens nothing and calls no command line (AMD-0027): the executor that ends a run proposes the next session in the application's new-session card, and the owner clicks it.
- `aos update` is the one launcher command any role may run, an agent included: it changes no project file; the `claude` command-line tool does the update.
- Only the owner answers in them, at their own terminal; never run those commands yourself, `aos sign` included.
- `aos launchers install` also adds `*.cmd text eol=crlf` to `.gitattributes`, once (ORD-0067).

## A long placement, and one that was cut

- Placing runs the whole suite once, as the test baseline of every order placed together; FIRMAR says so before the typed word, then a line per order and per baseline. A failure or Ctrl+C takes back what was written for each order not yet recorded (ORD-0067).
- Half placed (the process was killed): an order file listed in `director.lock` with no event of that ID in the log. The next FIRMAR names it and, after CONFIRM, withdraws it; the director does the same with `aos placement withdraw <ID> --reason "…"` (never an executor; it commits nothing). Its files move to `.analucia/views/half-placed/<ID>/`, its number is not given again, and `run finish` and `verify` do not count it as loose.

## Waiting for the suite, and records that are not code

- `aos check suite <ID>` writes the whole output to `.analucia/evidence/<ID>/suite.log` and prints a short summary. Start it as one background command, end the turn, read the summary when it ends; never poll it (ORD-0067).
- A commit that touches only `.analucia/views/**`, `.analucia/drafts/**` or `.analucia/backlog.md` needs no order trailer; `project.json` does. `aos decision record` and `aos backlog add` refuse a forbidden name before anything is recorded.

## How a signed order reaches main

One policy, written here once (ORD-0056, OBS-243). The director entrypoint, `aos sign` (FIRMAR), `aos release push` and `docs/INDEX.md` point to this section and say nothing different.

- **Inside the project:** a signed order reaches `main` as **its own straight commits**: by reference (a fast-forward: the order branch is pushed to `main` and the local `main` moves there) or, when the branch ends in a merge commit without the trailer of the order, applied one by one on what GitHub has of `main`, each with its trailer (ORD-0054). Nothing else is offered inside the project: no squash, no forced push, no `--no-verify`.
- **To the public repository:** a release is **one squash commit**, from the branch `release-<version>` that `aos release push <version>` makes; the owner merges it there. The check `public-main` accepts it by tree, so the owner's click never blocks a release.
- **When FIRMAR cannot bring the signed order to `main` itself** (the push is refused, a commit conflicts, or two orders overlap in the log), it prints first the address of the compare page of the repository (`main` against the order branch, expand 1), which opens the pull request, and one line: open it, press Create pull request, then Merge. With or without `gh`, never a command for the owner. `aos next` says the same: the link is the way, never a dated cherry-pick.
- **Two orders in a row:** when their files do not overlap, FIRMAR brings the second branch up to date by itself (ORD-0051). When they overlap only in the log (one hash chain), it does not merge: it names the order to sign first.
- **An empty Enter at the question to merge** leaves the signed work off `main`: FIRMAR says so in one line, ends with no plain OK, and offers the step again when it is opened again on that branch.
