# E_HANDOVER

Who acts: `director`

## What happened

The hook refused a director's write in `.analucia/drafts/`: the context of the session is more than 15 points above `handover_at` (default 70 %) and this session has not written its handover.

## What to do next

**Run aos handover --notes <file> with what is in progress and why, then tell the owner to open a new session.** (director)

1. Write the notes file: what is in progress and why, never the conversation.
2. `aos handover --notes <file>` writes `.analucia/views/director-handover.md` with the state taken from the tool.
3. Your last line tells the owner to open a new session, not to continue this one.

## Patterns

- A new director session declares its role and the declaration prints the handover.

## Trade-offs

- If the usage figures cannot be read nothing is refused, and the director status says the measure is missing.

## Gotchas

- Only a write in the drafts is refused; reads and the handover itself are free.
