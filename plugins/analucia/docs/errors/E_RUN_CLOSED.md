# E_RUN_CLOSED

Who acts: `executor`

## What happened

The hook refused a Write, Edit or NotebookEdit, a shell command that writes a project file, or a `git commit` of a session whose run is finished; or `aos run start` / `aos run take` was called from that session: "esta corrida está cerrada: la siguiente se abre desde el director". A closed run stays closed: the session answers a wake-up or a message with that one line, writes nothing, and the Stop hook lets the turn end (OBS-249). Nothing was written.

## What to do next

**Write nothing: the next run opens from the director; answer with the one line the hook gave and let the turn end.** (executor)

1. Answer with the one line.
2. A finding for the director goes into the next run's report, not into this session.

## Patterns

- Commit and push before `aos run finish`: after it a commit is refused; a push of what is already committed is not.

## Trade-offs

- The file-writing tools, a shell write and a commit are held after the close; a read, `git status`, `git log` and a push are never refused.

## Gotchas

- A closed session cannot start or take a run: the next one opens in its own session.
