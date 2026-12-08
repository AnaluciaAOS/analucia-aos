# E_RUN_BRANCH

Who acts: `executor`

## What happened

`aos run finish --outcome done` found another branch checked out than the branch of the order (the local branch whose name starts with the order's ID in lowercase and a hyphen, else the remote one) and could not switch to it: there are loose changes (the log and the evidence aside), or that branch lacks the order's last commit. The message names the branch expected, the one checked out and the step. Nothing was recorded and no attempt was consumed.

## What to do next

**Leave the folder as the message says (no loose change, the order's last commit on its branch), then finish the run again.** (executor)

1. Read the step in the message.
2. Commit each loose change on the branch it belongs to, or bring the missing commit to the order's branch.
3. Finish the run again.

## Patterns

- Create the branch of the order before the first commit, and stay on it.

## Trade-offs

- A switch is never forced and never discards a change, so a folder that is not clean stops the finish.

## Gotchas

- Only the outcome `done` switches; `parts_cap`, `blocked` and the others leave the folder where it is.
