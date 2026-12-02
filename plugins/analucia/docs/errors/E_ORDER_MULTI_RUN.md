# E_ORDER_MULTI_RUN

Who acts: `director`

## What happened

The order linter refused a draft whose text plans its work over two or more runs (a plan per run, "run 2 does …", a table of runs) or keeps a spare run. The message is one line for the owner: "<borrador>: una orden es una sola corrida; divide el alcance en dos órdenes separadas". Nothing was placed and nothing was queued.

## What to do next

**Split the scope into two separate orders, each one run, and take out of the draft every plan per run and every spare run; then run aos drafts again.** (director)

1. Director: write one draft per piece of the scope; each is one run.
2. Remove any wording that plans runs or keeps a spare one.

## Patterns

- An order is one run. A scope that needs two runs is two orders.
- The lock holds for drafts created on or after 2026-11-26; orders already placed and their amendments are history.

## Trade-offs

- More, smaller orders, each ending in its own report.

## Gotchas

- `budget_max_attempts` stays: it is the limit of new attempts after a run that failed. A draft never describes it as a plan or a reserve.
