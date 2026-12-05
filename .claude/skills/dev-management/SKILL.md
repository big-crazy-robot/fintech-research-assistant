---
name: dev-management
description: Reference for the bug and task tracker under `management/` — folder layout, the commands that create entries, attach screenshots and rebuild indexes, the id scheme, the severity scale, the full bug and task status vocabularies, the language rule, and how an entry links a document. Use when filing, updating, closing or reading a bug or task entry, attaching a screenshot, or editing anything under `management/`.
---

# Management tracker

What counts as an entry, which folder it goes in, and confirming, resolving and closing a bug are in
the rule [project-tracking](../../rules/project-tracking.md); this is the reference behind it.

## Where things live

| What                  | Where                                                                                                                                                                                             |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bugs, one per file    | `management/bugs/<module>/BUG-XXXX-<slug>.md`; closed ones move to `management/bugs/done/` with `git mv`                                                                                          |
| Tasks, one per file   | `management/tasks/<module>/TASK-XXXX-<slug>.md`, same shape; closed ones move to `management/tasks/done/`                                                                                         |
| Screenshots           | `management/bugs/attachments/<MONTH>-<YEAR>/` and the same under `tasks/` — filed with the attach command, never copied in by hand                                                                |
| Audit log (automatic) | `management/logs/<author-slug>/<date>/<session8>.log` — hook-written, never edited by hand                                                                                                        |
| Indexes (generated)   | `management/bugs/INDEX-<MONTH>-<YEAR>.md` and the same under `tasks/` — rebuilt by `python management/new.py index`, never edited                                                                 |
| Flat bug table        | `qa-artifacts/bug-tracker.tsv` — rebuilt with the indexes, git-ignored; a view for sorting outside the repository                                                                              |
| Decisions             | `management/decisions/ADR-NNNN-<slug>.md` — one record per settled fork that outlives an entry                                                                                                    |

The entry file is the record; the indexes and the flat table are regenerated from it, so editing one
of them changes nothing.

## Creating an entry

```bash
python management/new.py bug  --found=app --module=auth --severity=P1 --title="Sign-in loops on expired token"
python management/new.py task --module=auth --priority=P1 --title="One password for both apps"
python management/new.py attach BUG-2W7F shot.png --note="what the shot shows"
python management/new.py index    # after a hand edit: a status change, a git mv into done/
```

The script makes the id, fills the template and rebuilds the indexes; nothing validates entries
afterwards, so copy the template by hand only if the script cannot run. `--req`, `--area`,
`--assignee` and `--source` are optional; a task may take `--batch` (an issue key or
`<date>-<slug>`), a label that groups tasks in the index and never merges two into one file. Append
to an entry's Log, never rewrite it.

- **Id:** four random characters of digits and capitals — `BUG-2W7F`, `TASK-G45D` — never the next
  number in line, because a counter makes two people collide on separate branches. Global, permanent,
  never renumbered or reused.
- **Severity:** `P0` crash, data loss, **a feature nobody can get through**, release blocker · `P1`
  feature broken · `P2` inconvenience or edge case · `P3` cosmetic. Ask what the person cannot do,
  never what the runtime did: a feature that cannot be carried to a usable end is `P0` whether or not
  anything crashes. A task's priority reads P0 critical · P1 high · P2 normal · P3 low.
- **Bug status** is one value, in groups. Found, set by whoever files it: `FOUND_IN_CODE` ·
  `FOUND_IN_APP` · `FOUND_IN_CODE_AND_APP`. Confirmed, set by the developer **before a line of code
  changes**: `CONFIRMED_IN_CODE` · `CONFIRMED_IN_APP` · `CONFIRMED_IN_CODE_AND_APP`. Working:
  `IN_PROGRESS` · `IN_REVIEW` · `BLOCKED` · `RESOLVED` · `REOPENED`. Closed, each needing a `closed:`
  date and a `git mv` into `done/`: `CLOSED_FIXED` · `CLOSED_NOT_A_BUG` · `CLOSED_WONT_FIX` ·
  `CLOSED_CANNOT_REPRODUCE` · `CLOSED_DUPLICATE`.
- **Task status:** `TODO` · `IN_PROGRESS` · `IN_REVIEW` · `BLOCKED` · `RESOLVED` · `REOPENED` ·
  `CLOSED_DONE` · `CLOSED_CANCELLED`.
- **`req:`** a bare reference to the brief, e.g. `TASK:hybrid-query` or `TASK:deliverables`, never markdown in front matter.

## Screenshots

Always through `attach`: it copies the image, files it under the month it is **filed** in, names it
`BUG-2W7F_30-JULY-2026_18-12_<slug>.png` (id first, so a stray file stays traceable) and appends a
dated line to the entry's `## Screenshots`.

- The section is append-only: a bug that changed over three weeks keeps a shot per state, so shots of
  one entry may sit in different month folders.
- Images only (png, jpg, gif, webp), under 4 MB, cropped to what matters — git keeps every byte for
  ever, and the command refuses anything else. A screen recording is not committed: link it.
- The command does not stage: `git add` the image with the entry, or the link points at nothing. The
  attachments folder sits beside the module folders, so the link survives the move into `done/`.

## The language of an entry

Latin script, English unless the developer said otherwise: the id, title, file name, front matter,
headings and Log lines are read by people who do not share a language, and the file name is slugged
from the title keeping only `a-z0-9`, so a title in another script collapses to `BUG-2W7F-entry.md`.
Only the description may be in another script, and only when the developer asked for it.

## Naming a document in an entry

A document is a markdown link to that document by relative path:
`[the brief](../../../docs/TASK.md)`.

- No `#` fragments, no HTML `<a>`. One link per document per sentence: the first mention carries it,
  later ids stay bare.
- Ids are not documents: an id alone means nothing, so name the owning document and let it carry
  the link. A historical or re-issued id points at nothing — leave it plain. An entry never links to
  itself.
- Front matter stays plain ids. The only embed an entry carries is a screenshot, which `attach`
  writes.
