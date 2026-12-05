---
id: TASK-KQBL
title: 'Evaluation questions and script'
priority: P2
status: RESOLVED
module: eval
area: ''
batch: ''
created: 2026-12-04
closed:
assignee: ''
req: 'TASK:deliverables'
source: ''
---

# TASK-KQBL — Evaluation questions and script

- **Goal:** The engine is checked against questions with known answers.
- **Done criteria:**
  - `uv run python -m eval.run` reports pass or fail per question with the reason
  - the expected values are verified against the real reports
- **Log:**
  - 2026-12-04 — created.
  - 2026-12-04 — script and nine questions written; 8/9 on stand-in filings (the ninth needs real text). Expected values still to be verified on the real reports.
  - 2026-12-05 — the script now asks the running server through the API. Real reports: 7 of 9 at first, 9 of 9 after the ordering fix, on two runs (one after a restart).
  - 2026-12-05 — 9 of 9 again on the final state after the review fixes and a full fresh run.

## Screenshots

None yet. Add one with `python management/new.py attach <id> <image> --note="what it shows"`.
