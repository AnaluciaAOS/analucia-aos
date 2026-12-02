# E_DENIED_COMMAND

Who acts: `director`

## What happened

An order, an amendment or a check requires a command that the permission profile denies (a push to `main`, `git reset --hard`, a recursive delete, a database command). An executor could never run it.

## What to do next

**Rewrite the order so it asks for the allowed way the message names instead of the command the permission profile denies, then run aos drafts again.** (director)

1. Director: replace the command by the allowed way in the message (a release branch and the owner's merge; `git reset -q`; leave the folder and list it).
2. Run `aos drafts` again.

## Patterns

- The linter matches the order against the same deny list the profile is written from.

## Trade-offs

- A line that only describes a ban ("never push to main") is not read as a command.

## Gotchas

- Deleting a branch on `origin` is done by FIRMAR when the order is closed.
