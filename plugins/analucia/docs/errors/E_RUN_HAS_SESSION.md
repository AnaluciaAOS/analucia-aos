# E_RUN_HAS_SESSION

Who acts: `executor`

## What happened

`aos run take` or `aos run start` found an open run held by a session that is still live: it has not ended and has an event in the log in the last 30 minutes. The message is one line, "<ID> corrida <N> ya tiene sesión (<session>): sigue en esa, no en esta" (OBS-258). Nothing was recorded.

## What to do next

**Go on in the session that holds the run (the message names it) and open no other session for it.** (executor)

1. Close this session without working.
2. If the other session is really gone, wait for its 30 minutes, then `aos run take`.

## Patterns

- One session per run: the director opens one card per run, and `aos dispatch --brief` prints the brief once for each.

## Trade-offs

- "Live" is read from the log alone; no heartbeat is written. A session that works for 30 minutes without any event can be taken over.

## Gotchas

- A session that ended (its session end is in the log) never holds a run.
