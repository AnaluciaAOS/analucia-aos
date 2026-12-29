# E_PUSH_REFS

Who acts: `executor`

## What happened

The push guard could not list the commits of a ref git handed to the pre-push hook (for example its remote commit is unknown here), so it cannot judge the push. Nothing left the computer.

## What to do next

**Fetch the remote so git knows the commits it names, then push again; if it persists tell the director.** (executor)

1. `git fetch origin`.
2. Push again.

## Patterns

- The guard reads the log of the repository's main folder (read only) and the log of the current folder, and checks the whole chain of each.

## Trade-offs

- A broken or missing log refuses the push instead of guessing which runs are open: a push is never judged by a log that cannot be trusted.

## Gotchas

- No switch turns the check off, and `--no-verify` is out of scope.
