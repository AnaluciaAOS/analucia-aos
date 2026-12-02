# E_LOOSE_FILE

Who acts: `director`

## What happened

`aos drafts` found a numbered verify file in `.analucia/drafts/` with no order file next to it: the loose copy of a draft. Nothing was placed for it.

## What to do next

**Delete the loose numbered file; a draft is named by its topic.** (director)

1. Delete the file the message names.
2. Keep the draft as `draft-<topic>.md` with `draft-<topic>.json`; the number is given when the owner places it.

## Patterns

- `aos preflight draft-<topic>` and `aos drafts --try <topic>` read the draft in memory, so no numbered copy is needed to try it.

## Trade-offs

- None.

## Gotchas

- A numbered file left in the drafts folder takes a number that a later order would need.
