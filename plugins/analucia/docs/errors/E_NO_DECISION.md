# E_NO_DECISION

Who acts: `director`

## What happened

`aos drafts`, a placement or `aos amend` refused a draft or an amendment: its `decision:` line is missing, or it equals no decision recorded in the log. An order or an amendment comes only from a decision the owner gave. Nothing was placed.

## What to do next

**Record the owner's words with aos decision record, copy the same text into the decision line, or send the idea to aos backlog add.** (director)

1. The owner decided it: `aos decision record --draft <topic> --text "<his words>"` (or `--order <ID>`), and write the same text in the `decision:` line of the draft.
2. The owner did not decide it yet: `aos backlog add "<idea>"`. An idea is never an order.

## Patterns

- One line of the owner's words, recorded once, copied exactly.

## Trade-offs

- A decision must exist before the draft; the draft cannot be placed on the director's own words.

## Gotchas

- White space is ignored when the two texts are compared; any other difference is a different decision.
