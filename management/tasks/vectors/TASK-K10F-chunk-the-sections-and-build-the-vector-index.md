---
id: TASK-K10F
title: 'Chunk the sections and build the vector index'
priority: P1
status: RESOLVED
module: vectors
area: ''
batch: ''
created: 2026-12-04
closed:
assignee: ''
req: 'TASK:vector-index'
source: ''
---

# TASK-K10F — Chunk the sections and build the vector index

- **Goal:** Every passage of the cut sections is searchable by meaning.
- **Done criteria:**
  - passages fit the embedding model's 256-token window
  - a search returns passage ids nearest first
  - the index is rebuilt cleanly on every run
- **Log:**
  - 2026-12-04 — created.
  - 2026-12-04 — splitter and ChromaDB index done; a second index holds graph facts as sentences. Built and checked on stand-in filings; the run on the four real reports waits for the SEC contact.
  - 2026-12-05 — verified on the real reports: 1,299 passages indexed; search works after a restart. Limit recorded in the README: only the server may open the data folder.

## Screenshots

None yet. Add one with `python management/new.py attach <id> <image> --note="what it shows"`.
