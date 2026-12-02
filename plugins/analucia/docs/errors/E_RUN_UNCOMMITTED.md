# E_RUN_UNCOMMITTED

Who acts: `executor`

## What happened

`aos run finish` found files left uncommitted in the project: a tracked file changed or a new file that is not ignored (the event log apart). Left there, that change later breaks the merge. Nothing was recorded and no attempt was consumed.

## What to do next

**Commit what is left with the trailer of the order (or remove what is yours and not part of it), push, then finish the run again.** (executor)

1. `git status` lists the files named in the message.
2. Commit each with the trailer line `Analucia-Order: ORD-NNNN`, or remove the ones that are not part of the order, then push and finish again.

## Patterns

- The report and the evidence of the order are committed before the run is finished.

## Trade-offs

- Every outcome is held: a run that stops half way leaves its files committed too.

## Gotchas

- A file that git ignores does not count.
