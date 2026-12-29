# E_PUSH_LOG_MISSING

Who acts: `director`

## What happened

The push guard found no `.analucia/events.jsonl` in the main working folder of the repository (the one that holds the git directory), so the runs of the orders cannot be found. Nothing left the computer.

## What to do next

**Restore .analucia/events.jsonl in the main folder of the repository from git, then push again from your folder.** (director)

1. In the main folder: `git checkout -- .analucia/events.jsonl`.
2. Push again.

## Patterns

- The guard reads the log of the repository's main folder (read only) and the log of the current folder, and checks the whole chain of each.

## Trade-offs

- A broken or missing log refuses the push instead of guessing which runs are open: a push is never judged by a log that cannot be trusted.

## Gotchas

- No switch turns the check off, and `--no-verify` is out of scope.
