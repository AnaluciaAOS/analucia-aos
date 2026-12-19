# E_NO_ORDER_PLACED

Who acts: `executor`

## What happened

`{order_placed}` could not be resolved: no commit in the history of the order's branch (of `HEAD` when the order has none) adds `.analucia/orders/ORD-NNNN.md`, so the order was never placed in git. In `aos verify` the check was not run and counts as failed; in `aos check trailer|paths|changed-tests --from {order_placed}` the check stops with this error.

## What to do next

**Commit the order file .analucia/orders/ORD-NNNN.md (the owner places it with aos sign), then run the check again.** (executor)

1. Make sure the order file is committed (an order is placed by `aos sign`, never by hand).
2. Run the check or `aos verify` again.

## Patterns

- `{order_placed}` is the commit that first added the order file (the oldest one, full SHA), resolved once per verify. It is the starting point of a range that holds the work of this order and nothing placed before it: `aos check trailer ORD-NNNN --from {order_placed}`.
- `{order_placed}` accepts the suffixes `^` and `~N`, like `{order_commit}`; both are fixed refs for `aos validate`.

## Trade-offs

- Work committed before the order was placed is outside the range; use a literal SHA when the check must include it.

## Gotchas

- A literal SHA still works; `{order_placed}` only saves writing it by hand.
