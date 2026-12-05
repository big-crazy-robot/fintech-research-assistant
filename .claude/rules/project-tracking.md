# Project tracking — bugs and tasks under `management/`

The repository carries its own bug and task list under `management/`, as plain markdown files, adapted
from the developer's larger project for this one-person assignment. Read the open entries and the recent
audit under `management/logs/` before working, so you continue prior work instead of repeating it, and
keep the entries current as you go. The mechanics — file shape, ids, the severity scale, the status
vocabulary, screenshots, the language rule, how documents are linked — are in the `dev-management`
skill: load it before you file, update or close an entry.

## What gets an entry

- **Tasks** are the product work of the brief: the steps of `PLAN.md` that build what the reviewers will
  run — the pipeline, the graph, the vector index, the hybrid engine, the API, the page, the evaluation,
  the README. Create the task — Goal, Done criteria, the part of the brief it serves — before starting it.
- **Bugs** are defects in that code, found while building or testing. Fixing a bug creates no task.
- Work that only helps build it — rules and skills, this tracker, hooks, the repository layout — gets no
  entry: do it; the commit and the automatic log are its record.

## Where an entry goes

One folder per area of the system, created with the first entry in it: `ingest`, `llm`, `vectors`,
`graph`, `query`, `api`, `frontend`, `eval`, `docs` (README and the AI log). Cross-cutting setup —
configuration, dependencies, packaging — goes in `platform`. Look at the existing folders before inventing
a name.

## The brief is the requirement

`docs/TASK.md` is the only specification. Reference the part an entry serves in its `req:` field
(`TASK:hybrid-query`, `TASK:frontend`, `TASK:deliverables`); never copy the brief into an entry. A decision
the brief leaves open goes into `PLAN.md`, or into `management/decisions/` when it is a settled fork worth
defending at the interview.

## Fixing a bug — confirm it, then fix it

1. Confirm it in the code: find the place the wrong behaviour comes from and say in one sentence why that
   code produces it. A symptom you cannot trace to a mechanism is not confirmed.
2. Confirm it on the running service — through the page for what a user sees, through the API for what is
   underneath, or with a failing test.
3. Only then fix it, and verify the fix the same way round.

## Statuses and the record

- Status values come from the one vocabulary in `dev-management`.
- There is no separate QA here: the developer closes an entry once its Done criteria are checked, sets the
  `CLOSED_*` value and the `closed:` date, and moves the file into `done/` with `git mv`.
- Create entries with `python management/new.py`; their ids are random and permanent.
- Every change to an entry appends a dated Log line. After an edit by hand, rebuild the indexes with
  `python management/new.py index`.
- The course of the work is logged automatically under `management/logs/` and never edited by hand.

## Checklist

- [ ] Open entries and the recent audit read before starting.
- [ ] A step of the plan → a task, created before the work; a defect → a bug; repository work got no entry.
- [ ] Bug confirmed in code and on the running service or by a test before the fix; the fix verified the same way.
- [ ] Entry created with `management/new.py`, in its area folder, with `req:` pointing at the brief.
- [ ] Status from the one vocabulary; closed entries moved into `done/`.
- [ ] Indexes rebuilt after a hand edit; `management/logs/` never edited.
