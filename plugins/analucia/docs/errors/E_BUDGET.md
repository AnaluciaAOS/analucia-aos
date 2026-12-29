# E_BUDGET

Who acts: `director`

## What happened

`aos run start` was refused because the order already used `budget_max_attempts` runs. The refusal is logged as a `run.finished` with outcome `budget_exhausted` and `refused_start: true`.

## What to do next

**Decide what happens to the order: withdraw it with aos order withdraw and issue a new order (an amendment never raises the budget); the executor stops.** (director)

1. Executor: stop and report; do not retry.
2. Director: read `aos history ORD-NNNN` and the evidence, then withdraw the order with `aos order withdraw <ID> --reason "completed by evidence ORD-NNNN | superseded by ORD-NNNN" --decision "<owner words>"` and write a new order. An amendment never raises the budget.

## Patterns

- Activity without progress ends in `budget_exhausted` instead of looping (Q-58).

## Trade-offs

- A hard attempt limit can stop an order that was one fix away; that cost is accepted to prevent loops.

## Gotchas

- The order stays `queued`; it does not move by itself.
- Minutes over budget do not refuse anything: `run finish` only records `over_budget: true`.
