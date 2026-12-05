---
id: TASK-YAP4
title: 'Project skeleton: settings, health endpoint, lint and tests'
priority: P1
status: RESOLVED
module: platform
area: ''
batch: ''
created: 2026-12-04
closed:
assignee: ''
req: 'TASK:deliverables'
source: ''
---

# TASK-YAP4 — Project skeleton: settings, health endpoint, lint and tests

- **Goal:** The project installs with one command and has lint, tests and a health endpoint.
- **Done criteria:**
  - `uv sync` installs on Python 3.14
  - `uv run ruff check .` and `uv run pytest` pass
  - `GET /api/health` answers
- **Log:**
  - 2026-12-04 — created.
  - 2026-12-04 — skeleton, settings, Ruff and pytest in place; 19 tests pass.
  - 2026-12-05 — gates on the final state: lint and format clean, 24 tests pass.

## Screenshots

None yet. Add one with `python management/new.py attach <id> <image> --note="what it shows"`.
