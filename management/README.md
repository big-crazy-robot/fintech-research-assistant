# Management

Tasks, bugs, decisions and the automatic work log of this project, as plain markdown files. The rules are
in [project-tracking](../.claude/rules/project-tracking.md), the mechanics in the
[dev-management](../.claude/skills/dev-management/SKILL.md) skill.

- **`tasks/`** — one file per task, `tasks/<area>/TASK-XXXX-<slug>.md`; closed ones move to `tasks/done/`.
- **`bugs/`** — one file per bug, `bugs/<area>/BUG-XXXX-<slug>.md`; closed ones move to `bugs/done/`.
- **`decisions/`** — one record per settled design fork, `ADR-NNNN-<slug>.md`, with the options and the
  reason; useful for the interview.
- **`logs/`** — written by a Claude Code hook: the sequence of work per session. Never edited by hand.

Areas: `ingest`, `llm`, `vectors`, `graph`, `query`, `api`, `frontend`, `eval`, `docs`, `platform`.

```bash
python management/new.py task --module=ingest --priority=P1 --title="Download and cut 10-K sections"
python management/new.py bug  --found=app --module=query --severity=P1 --title="Answer cites a chunk that was not retrieved"
python management/new.py index    # after a hand edit: a status change, a git mv into done/
```

Standard-library Python, no dependencies.
