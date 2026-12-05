---
id: TASK-6ZGN
title: 'Answer from numbered sources with a citation check'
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

# TASK-6ZGN — Answer from numbered sources with a citation check

- **Goal:** A question is answered only from numbered sources and every citation is checked.
- **Done criteria:**
  - the answer cites sources as [n]
  - a citation of a source that was not given is removed and reported
  - an unanswerable question gets "The documents do not say."
- **Log:**
  - 2026-12-04 — created.
  - 2026-12-04 — answer prompt and citation check done and tested. Built and checked on stand-in filings; the run on the four real reports waits for the SEC contact.
  - 2026-12-05 — verified on the real reports: the answers cite their sources, the citation check reports no unknown citation, the unanswerable question is refused.

## Screenshots

None yet. Add one with `python management/new.py attach <id> <image> --note="what it shows"`.
