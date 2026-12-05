---
id: TASK-UBVQ
title: 'Download the four filings and cut the key sections'
priority: P1
status: RESOLVED
module: ingest
area: ''
batch: ''
created: 2026-12-04
closed:
assignee: ''
req: 'TASK:ingest'
source: ''
---

# TASK-UBVQ — Download the four filings and cut the key sections

- **Goal:** The four annual reports are on disk and their key sections are cut into text.
- **Done criteria:**
  - the four reports are in `data/raw/`
  - every wanted section of each report is found; a missing one is an error
  - tests cover the table of contents, hidden blocks and table rows
- **Log:**
  - 2026-12-04 — created.
  - 2026-12-04 — downloader and section cutter written and tested on a fixture. BLOCKED: the SEC refuses clients without a declared contact; waiting for the developer's contact. Intel's report may not follow the Item order and needs a look once downloaded.
  - 2026-12-05 — the four real reports downloaded with the developer's contact and kept in data/raw; every section found. Intel's report is cut by its own chapter headings. Stray spaces before punctuation removed at the source.
  - 2026-12-05 — after the independent review: passages keep the full stop with its sentence; Intel's running page footers are dropped. 1,290 passages.

## Screenshots

None yet. Add one with `python management/new.py attach <id> <image> --note="what it shows"`.
