---
id: TASK-A4W9
title: 'Extract entities and relations and build the graph'
priority: P1
status: RESOLVED
module: graph
area: ''
batch: ''
created: 2026-12-04
closed:
assignee: ''
req: 'TASK:entities'
source: ''
---

# TASK-A4W9 — Extract entities and relations and build the graph

- **Goal:** Entities and relations from the reports form a graph in which every edge has evidence.
- **Done criteria:**
  - a relation whose quote is not in the text is dropped and counted
  - names of one issuer resolve to one node
  - the graph is saved and loaded unchanged
  - extraction is cached on disk
- **Log:**
  - 2026-12-04 — created.
  - 2026-12-04 — extraction, evidence check, entity resolution and graph done and tested. Built and checked on stand-in filings; the run on the four real reports waits for the SEC contact.
  - 2026-12-05 — real run: about 840 entities, 860 relations. The evidence check wrongly dropped 215 relations at first (quotes across a passage boundary, invented event names, punctuation); fixed at the cause, 55 dropped now. Short names the reports introduce are learned, which merged the duplicate company nodes.
  - 2026-12-05 — after the independent review: names are matched as whole words, the cache key covers the prompts and the schema, two-word surnames merge. Final run: about 820 entities, 824 relations, 63 dropped.

## Screenshots

None yet. Add one with `python management/new.py attach <id> <image> --note="what it shows"`.
