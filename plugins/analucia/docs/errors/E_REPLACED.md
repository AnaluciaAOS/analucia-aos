# E_REPLACED

Who acts: `director`

## What happened

A run was asked for an order that was withdrawn with `aos order withdraw`: its state is `superseded`, with the reason and the record that completed or replaced it. Nothing started and no attempt was used.

## What to do next

**Leave the withdrawn order alone and run the order named in the message, which completed or replaced it.** (director)

1. Read the message: it names the reason and the replacing record.
2. Run that record, or ask the director for its next run with `aos next`.

## Patterns

- An order that cannot move leaves with its reason, the owner's words and the record that took its place: `aos order withdraw <ID> --reason "completed by evidence ORD-NNNN | superseded by ORD-NNNN" --decision "<owner words>"`.

## Trade-offs

- A withdrawn order never comes back; the work continues in a new order.

## Gotchas

- Only a `queued` or `blocked` order is withdrawn; an `active`, `delivered` or `verified` one is refused.
- Withdrawing changes neither the attempts used nor the budget of the order.
