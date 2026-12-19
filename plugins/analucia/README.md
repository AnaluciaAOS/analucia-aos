# analucia (plugin)

Core plugin of Analucia AOS, version 0.26.0.

## A first session (adoption, ORD-0078)

The client types no command. The agent installs the plugin from the install text in the repository `README.md` ("A first session") and runs `aos launchers install`; the client opens a new session and double-clicks INICIAR. At the end of `aos init` the plugin writes `.analucia/ARRANQUE_DT.txt` (`lib/arranque.mjs`): the start text of the director with seven headings (Posture, Project, Role, Rules, Diagnosis, State, Task), its Role line being this project's own `role declare director` command. INICIAR copies it to the clipboard and says in Spanish to paste it as the first message in the DT's session; `aos next` says the same until the DT's first draft exists. Proof: `tests/adoption-start.test.mjs`. Not verified here: installing the plugin from the app's Plugins screen on a clean Windows, and the run with a real DT.

It implements the nomenclature in `core/NOMENCLATURE.md` (SPEC-0001): roles, orders, run outcomes, evidence levels and the append-only event log at `.analucia/events.jsonl`.

It contains the `aos` command line, the hooks that guard every Claude Code session (SessionStart, Stop, PreCompact, PreToolUse) and the owner texts in five languages. Every command and error page is listed in `docs/INDEX.md`.
