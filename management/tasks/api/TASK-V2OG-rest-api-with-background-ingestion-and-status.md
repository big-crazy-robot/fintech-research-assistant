---
id: TASK-V2OG
title: 'REST API with background ingestion and status'
priority: P1
status: RESOLVED
module: api
area: ''
batch: ''
created: 2026-12-04
closed:
assignee: ''
req: 'TASK:api'
source: ''
---

# TASK-V2OG — REST API with background ingestion and status

- **Goal:** The pipeline and the engine are reachable over REST, and processing does not block.
- **Done criteria:**
  - `POST /api/ingest` returns at once and `GET /api/ingest/status` reports stage and counts
  - `POST /api/query` returns answer, mode, entities and sources
  - a query before processing is refused with 409
  - a failed run reports why
- **Log:**
  - 2026-12-04 — created.
  - 2026-12-04 — endpoints done; API tests pass end to end with a fake model, and a run with the real model was driven over HTTP.
  - 2026-12-05 — verified on the real reports through the API; data written by an older version of the code is reported as 'process the documents again' instead of failing at start.

## Screenshots

None yet. Add one with `python management/new.py attach <id> <image> --note="what it shows"`.
