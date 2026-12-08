# E_VERIFY_BRANCH

Who acts: `director`

## What happened

`aos verify` found another branch checked out than the branch of the order and could not switch to it: there are loose changes (the log and the evidence aside), or that branch lacks a commit of the order. No check ran and nothing was recorded: another tree is never verified as the order's.

## What to do next

**Take the step the message names (a folder with no loose change, or the missing commit on the order's branch), then run aos verify again.** (director)

1. Read the step in the message.
2. Leave the folder with no loose change, or bring the missing commit to the order's branch.
3. Run aos verify again.

## Patterns

- After verify the folder stays on the order's branch: commit the evidence there.

## Trade-offs

- A verification waits for a clean folder rather than test a tree that is not the order's.

## Gotchas

- An order with no branch of its own (done on main) is verified on the current branch, as before.
