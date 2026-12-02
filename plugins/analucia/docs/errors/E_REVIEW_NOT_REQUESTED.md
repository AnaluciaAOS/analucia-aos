# E_REVIEW_NOT_REQUESTED

Who acts: `executor`

## What happened

`aos run finish --outcome done` found that the order (or its verify file) names a document for the owner and that no review of it was requested for this order. Without the request, the owner meets nothing to decide at the signature. Nothing was recorded and no attempt was consumed.

## What to do next

**Request the review of each document for the owner that the order names with aos review request, then finish the run again.** (executor)

1. `aos review request <path> --order ORD-NNNN` for each document named in the message.
2. Finish the run again.

## Patterns

- A verify file lists its documents in `owner_review`; an order may name them in a line "aos review request <path>".

## Trade-offs

- The request is checked for its format at the same time (E_REVIEW_DECISIONS), so the owner never meets that error.

## Gotchas

- A document changed after its request needs a new request; the signature shows it as waiting again.
