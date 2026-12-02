# E_OWNER_COMMAND

Who acts: `executor`

## What happened

A text for the owner holds a command for him to run (a code span, a block, or a line that starts with `aos`, `git`, `node` or another shell command). Nobody hands the owner a command: his steps are launchers, clicks and words. The same lock reads the section `## Para el dueño` of a report (`aos report check`, `aos run finish`), an ask (`aos ask open`) and the sections `## Para el dueño` and `## Decisiones` of a document for review (`aos review request`). Nothing was recorded.

## What to do next

**Rewrite the text for the owner as what he decides or does with a click, naming the launcher the message gives, never a command to run, then run the command again.** (executor)

1. Name the step as the launcher the message names (FIRMAR, ESTADO, DETENER…), as the card he clicks, or as the decision in words.
2. For a report check with `aos report check ORD-NNNN`, then finish again. An ask is a director file: finish `needs_decision` and tell the director.

## Patterns

- What the owner decides goes in `## Decisiones` of a document for review, as a question with its options.

## Trade-offs

- Only the owner sections are read; commands in the evidence are normal.

## Gotchas

- A word such as `git` in plain prose is fine; a code span, a block or a line that starts with a command is not.
