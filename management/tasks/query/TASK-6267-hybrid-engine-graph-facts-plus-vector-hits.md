---
id: TASK-6267
title: 'Hybrid engine: graph facts plus vector hits'
priority: P1
status: RESOLVED
module: query
area: ''
batch: ''
created: 2026-12-04
closed:
assignee: ''
req: 'TASK:hybrid-query'
source: ''
---

# TASK-6267 — Hybrid engine: graph facts plus vector hits

- **Goal:** An answer draws on graph facts around the question's entities together with the nearest passages.
- **Done criteria:**
  - entities in the question are recognised
  - facts connecting two entities come first, the rest ranked by meaning
  - with no entity the answer comes from passages and says so
- **Log:**
  - 2026-12-04 — created.
  - 2026-12-04 — hybrid engine done; facts ranked through a facts index after ranking by evidence passage proved too weak. Built and checked on stand-in filings; the run on the four real reports waits for the SEC contact.
  - 2026-12-05 — real data: supplier facts ranked below competitor facts, so two evaluation questions failed. Facts are now ordered by the kind the question asks for (one small model call), then by meaning over statement plus quote. Evaluation 9 of 9.

## Screenshots

None yet. Add one with `python management/new.py attach <id> <image> --note="what it shows"`.
