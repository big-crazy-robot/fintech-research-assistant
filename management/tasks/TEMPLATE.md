---
id: TASK-XXXX
title: '<one-line summary>'
priority: P2
status: TODO
module: <module>
area: '<finer area>'
batch: ''
created: <date>
closed:
assignee: ''
req: ''
source: ''
---

<!--
One file per task. Create it with:

  python management/new.py task --module=<area> --priority=P2 --title="..." --req="TASK:<part>"

Areas: ingest, llm, vectors, graph, query, api, frontend, eval, docs, platform.
A task is a step of PLAN.md that builds what the reviewers run. Work on the repository itself
(rules, skills, this tracker, hooks) gets no entry.

  priority  P0 critical · P1 high · P2 normal · P3 low
  status    TODO · IN_PROGRESS · IN_REVIEW · BLOCKED · RESOLVED · REOPENED ·
            CLOSED_DONE · CLOSED_CANCELLED (closed: date set, file moved to tasks/done/ with git mv)
  req       the part of docs/TASK.md this task serves, e.g. TASK:hybrid-query — never a copy of it

English, Latin script. Append to the Log, never rewrite it.
-->

# TASK-XXXX — <title>

- **Goal:** what must be true when this is done.
- **Done criteria:**
  - a checkable condition (an endpoint answers, a test passes, the README section exists)
- **Log:**
  - <date> — created.

## Screenshots

None yet. Add one with `python management/new.py attach <id> <image> --note="what it shows"`.
