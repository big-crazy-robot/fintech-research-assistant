---
id: BUG-XXXX
title: '<one-line summary>'
severity: P2
status: FOUND_IN_APP
module: <module>
area: '<finer area>'
found: <date>
closed:
assignee: ''
req: ''
source: ''
---

<!--
One file per bug. Create it with:

  python management/new.py bug --found=app --module=<area> --severity=P2 --title="..."

Areas: ingest, llm, vectors, graph, query, api, frontend, eval, docs, platform.

  severity  P0 crash / data loss / nothing works · P1 feature broken · P2 inconvenience · P3 cosmetic
  status    FOUND_IN_CODE · FOUND_IN_APP · FOUND_IN_CODE_AND_APP →
            CONFIRMED_IN_CODE · CONFIRMED_IN_APP · CONFIRMED_IN_CODE_AND_APP (before any code changes) →
            IN_PROGRESS · BLOCKED · RESOLVED · REOPENED →
            CLOSED_FIXED · CLOSED_NOT_A_BUG · CLOSED_WONT_FIX · CLOSED_CANNOT_REPRODUCE · CLOSED_DUPLICATE
            (closed: date set, file moved to bugs/done/ with git mv)
  req       the part of docs/TASK.md the behaviour belongs to, e.g. TASK:hybrid-query

English, Latin script. Append to the Log, never rewrite it.
-->

# BUG-XXXX — <title>

## What to do

One or two sentences naming the change, in plain words.

## Symptom (actual)

What actually happens.

## Expected

What should happen instead.

## Steps to reproduce

1. …

## Root cause

Fill in once known — the real cause, not the symptom.

## Process checklist

- [ ] Confirm it in the code — the exact place the behaviour comes from
- [ ] Confirm it on the running service or with a failing test
- [ ] Apply the fix
- [ ] Verify the fix the same way
- [ ] Close: status, `closed:` date, `git mv` into `bugs/done/`, `python management/new.py index`

## Screenshots

None yet.

## Log

- <date> — filed.
