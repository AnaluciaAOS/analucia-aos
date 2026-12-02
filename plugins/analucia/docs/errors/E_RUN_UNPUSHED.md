# E_RUN_UNPUSHED

Who acts: `executor`

## What happened

`aos run finish --outcome done` found that the branch of the order has commits that origin does not have (or was never pushed). Delivered work that exists only on this computer cannot be verified. Nothing was recorded and no attempt was consumed.

## What to do next

**Push the branch of the order to origin, then finish the run again.** (executor)

1. `git push origin <branch>`, a command of its own.
2. Finish the run again.

## Patterns

- Commit and push at the end of each part, so the last push is already there.

## Trade-offs

- Only `done` is held: any other outcome may end with work not pushed.

## Gotchas

- A project with no `origin` remote is not held by this lock.
