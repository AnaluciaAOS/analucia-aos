# E_EXECUTOR_LANE

Who acts: `executor`

## What happened

The hook refused a tool call of a session declared executor: a write in `.analucia/drafts/` (drafts are the director's) or a shell command that writes a project file by hand (`sed -i`, a redirection of `echo`, `cat` or `printf`, a here-doc). Nothing was written.

## What to do next

**Write with the Write or Edit tool only, and leave drafts to the director: report what you found in the report as pending.** (executor)

1. Write or change a project file with the Write or Edit tool.
2. A finding for the director goes into the report of the order as pending; a draft is the director's to write.

## Patterns

- A scratch file outside the project may be written with any command.
- A read-only command is never refused.

## Trade-offs

- The hook judges the command text: a program that writes a project file as a side effect is not seen by it, and the rule is the same.

## Gotchas

- A director session is not held by this hook; only a session that declared the role executor is.
