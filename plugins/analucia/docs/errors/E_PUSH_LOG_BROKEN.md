# E_PUSH_LOG_BROKEN

Who acts: `director`

## What happened

The push guard (`aos check-push`) read `.analucia/events.jsonl` of the main folder or of the current folder and its hash chain is broken (a line was altered, removed or reordered). Nothing left the computer.

## What to do next

**Restore .analucia/events.jsonl of the folder the message names from git and confirm with aos verify-log; nobody edits the log by hand, then push again.** (director)

1. `node plugins/analucia/bin/aos.mjs verify-log` in that folder shows the first broken line.
2. Director: `git checkout -- .analucia/events.jsonl` there, then push again.

## Patterns

- The guard reads the log of the repository's main folder (read only) and the log of the current folder, and checks the whole chain of each.

## Trade-offs

- A broken or missing log refuses the push instead of guessing which runs are open: a push is never judged by a log that cannot be trusted.

## Gotchas

- No switch turns the check off, and `--no-verify` is out of scope.
