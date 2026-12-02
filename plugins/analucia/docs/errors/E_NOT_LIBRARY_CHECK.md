# E_NOT_LIBRARY_CHECK

Who acts: `director`

## What happened

`aos drafts` (or the placement) refused a verify file: a check runs a raw command (a `grep … | head`, a hand-written path list) that is not a library check, the project's test command or a short read-only command; or a `build` order lacks `suite` or `changed-tests`.

## What to do next

**Replace each check the message names by a library check (aos check --list) or the project test command, then run aos drafts again.** (director)

1. Director: open the verify file; for each named check use the library check the message points to (`aos check report-line`, `aos check text`, `aos check paths`, `aos check suite`, `aos check changed-tests`).
2. Run `aos drafts`.

## Patterns

- One library check per promise; the failure says who fixes it.

## Trade-offs

- Fewer free-form checks, but none is written by hand for one order again.

## Gotchas

- A check with nothing to check fails unless the check carries `--empty-ok`, which FIRMAR shows before the typed PLACE.
