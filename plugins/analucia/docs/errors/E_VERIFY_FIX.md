# E_VERIFY_FIX

Who acts: `director`

## What happened

`aos verify-fix` refused a correction of a check. A correction changes only the `run` of one check of the order's verify file; it never renames a check, never changes its expected exit and never deletes it. Nothing was changed.

## What to do next

**Correct only the command of one check, naming it exactly and keeping its expected exit; the message says what was refused.** (director)

1. Read the message: the name is not exact, the expected exit would change, the new command does not parse, or the verify file is not listed in `.analucia/director.lock`.
2. Run `aos verify-fix <ID> --check "<exact name>" --run "<new command>" --decision "<owner words>"` again.

## Patterns

- The old text of the verify file is kept in `.analucia/verify/<ID>.history/`, the lock line is refreshed in the same step and one event records the old and the new command.
- FIRMAR prints "check corrected on <date> by the owner's decision: <words>" for that order.

## Trade-offs

- A check that is wrong can be fixed, but never made weaker: a different expected exit or name is a new order.

## Gotchas

- An executor session is refused with `E_EXECUTOR_LANE`; the owner's words are required (`E_NO_DECISION`).
