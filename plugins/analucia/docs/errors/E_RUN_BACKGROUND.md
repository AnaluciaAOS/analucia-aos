# E_RUN_BACKGROUND

Who acts: `executor`

## What happened

`aos run finish` found that this session left a task in the background (a command run in the background, a monitor, a scheduled wake-up, a schedule, an agent or a workflow) and did not stop it. The PreToolUse hook records every such task of a session that has an open run, and every one it stops. A run that closes while one is open keeps waking its session up afterwards (OBS-249). Nothing was recorded and no attempt was consumed.

## What to do next

**Stop each task the message names (TaskStop, CronDelete, or ScheduleWakeup with stop), then finish the run again.** (executor)

1. Stop each task named in the message with the tool that matches its kind.
2. Finish the run again.

## Patterns

- Run the whole suite in the background after the last edit, read its result, and stop the task before finishing.

## Trade-offs

- The hook runs before a tool, so it never sees the id of a background command, nor that one ended by itself. A stop closes the oldest open task of its kind; a task that ended by itself stays recorded until one stop is issued for it (the tool may answer that there is nothing to stop; the hook has recorded the stop all the same).

## Gotchas

- Only the session that owns the run is held; a task started by another session is not seen.
