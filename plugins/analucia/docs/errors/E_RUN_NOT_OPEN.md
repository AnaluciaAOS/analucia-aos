# E_RUN_NOT_OPEN

Who acts: `executor`

## What happened

`aos run wait` or `aos run continue` found no run to act on: the order has no open run, or its run is not waiting for the owner. Nothing was recorded.

## What to do next

**Start or take the run first (aos run start), or check the order with aos next; only an open run can wait for the owner.** (executor)

1. `aos next` says what the order needs now.
2. With the run open, `aos run wait <ID> --for "<the owner's one step>"`; when he says it is done, `aos run continue <ID>`.

## Patterns

- One line for the step: what the owner must do, in his words.

## Trade-offs

- A waiting run still counts as the order's open run; it only stops counting for `wip_limit`.

## Gotchas

- After `aos run continue` check the step yourself before you go on.
