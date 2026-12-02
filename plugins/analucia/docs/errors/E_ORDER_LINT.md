# E_ORDER_LINT

Who acts: `director`

## What happened

The order linter of `aos drafts` refused a draft: a part (`## Part N`) has no check named `part N: …`, the order has no table "If this fails, do this" with a row per check, a row only says to retry, or a preflight check looks at a state a part of the order changes.

## What to do next

**Fix what the message names (a part without its check, the table "If this fails, do this", or a preflight check on a state a part changes), then run aos drafts again.** (director)

1. Director: add the missing check, row or fix named in the message.
2. Each row says who acts (executor, director or owner) and what changes before the next attempt.
3. A preflight check on a path a part moves accepts both states (`before || after`).

## Patterns

- A check of a part starts its name with `part N:`.

## Trade-offs

- A longer order, but a failed check always says who acts and what to do.

## Gotchas

- "Run it again" is not an action.
