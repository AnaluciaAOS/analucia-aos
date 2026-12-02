# E_OUTCOME_MISMATCH

Who acts: `executor`

## What happened

`aos run finish` was given an `--outcome` that differs from the last line of the report (`OUTCOME: <outcome>`), in either direction. The report and the log must say the same. Nothing was recorded and no attempt was consumed.

## What to do next

**Make the last line of the report and the outcome of the run the same, then finish the run again.** (executor)

1. Decide which is true, and change the report line or the `--outcome` so both agree.
2. Run `aos report check ORD-NNNN`, then finish again.

## Patterns

- Write the last line of the report last, once the outcome is known.

## Trade-offs

- A report with no `OUTCOME:` last line is not compared (`aos report check` asks for the line).

## Gotchas

- Trailing blank lines do not count: the last line with text is the one compared.
