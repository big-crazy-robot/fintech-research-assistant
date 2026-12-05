---
name: dev-pr-review
description: Reviews or re-checks a GitHub pull request with the `pr-review-lean` and `pr-recheck` workflows and publishes the review so the author can act on every finding. Use when asked to review a pull request, to re-check one after the author pushed fixes, or to post review findings.
---

# Pull request review

The fan-out and the re-check are workflow scripts in `.claude/workflows/`, run through the Workflow
tool — use them rather than improvising, and change them rather than working around them. Each
script's `meta.whenToUse` lists its arguments.

- **Review:** `pr-review-lean.js` — one shared scout brief, finders sized to the diff, adversarial
  verification of critical and high findings. Pins `headSha` and `baseSha`.
- **Re-check after the author's fixes:** `pr-recheck.js` — diffs `reviewedSha..headSha` and rules on
  each finding. With `resolve: true` it also replies on and closes the threads it confirmed fixed;
  that writes to someone else's pull request, so it is opt-in.

Both work from commit SHAs, never a branch name: a branch that moves mid-review makes an agent read a
revision nobody is reviewing and report a finding that is already fixed, and a false finding costs
more than a missed one because it sends the author to finished work.

The scripts return findings; publishing them is yours, and the discipline lives there:

- Label each finding P0 (must-fix: correctness, security, reliability), P1 (should-fix: scaling,
  maintainability) or P2 (nice-to-have).
- Anchor every finding to a line of the diff. One left in summary prose is the one the author misses,
  and `pr-recheck` finds findings through their threads. GitHub anchors only inside the diff, so a
  finding about a file the pull request does not touch goes into the summary as an explicit
  `- [ ]` checklist, never buried in prose.
- Re-check every P0 against the code yourself before publishing; never post a subagent's finding
  unverified.
- State provenance on each finding: introduced by this pull request, or there before and merely
  touched.
- A suggested fix carries its own acceptance criterion — for a size cap, a named constant, decided
  per endpoint and written into the contract (rule [api](../../rules/api.md)) — so the fix does not
  quietly change an unrelated caller.
- Publish as `COMMENT`; use Request changes only when the developer asked — a blocking gate on
  someone else's pull request is their call. Offer to escalate.
- Post the findings as one review with its inline comments, its `commit_id` set to the review's
  `headSha`, and pass that same `headSha` to `pr-recheck` as `reviewedSha`, so the re-check diffs
  against exactly what was reviewed. Without `reviewedSha`, `pr-recheck` takes your newest review
  that carries more than one inline comment.
