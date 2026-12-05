export const meta = {
  name: 'pr-recheck',
  description: 'Cheaply re-check whether a previous PR review\'s findings were actually fixed',
  whenToUse:
    "After you have reviewed a PR and the author has pushed fixes. Pass the PR number as args, or {pr, reviewedSha?, hunt?, adversarial?, resolve?, force?}. Discovers your own last review and its inline comments from GitHub, resolves untouched-file findings for free unless the author says the fix landed in another file, and spends agents only on what actually moved. DO NOT REACH FOR THIS ON A SMALL DELTA. First run `git log --oneline --no-merges <reviewedSha>..<head> ^origin/<base>` — the PR's own commits, leaving out what a base merge brought in — and total those commits' own changed lines — under roughly 5,900 — about 100k tokens of delta — reading them with `git show` is cheaper, faster and more accurate than re-checking them with agents, because an agent pays a six-figure startup cost before it reads a line and a delta that size costs a few thousand. The workflow carries the same floor as a backstop: under it, the two optional phases (`hunt` and the automatic `refute` triggers) are refused and said so in the return, but triage and the verifiers still run, so it is not free and it is not a substitute for not launching. It earns its cost on a delta too large to hold in one head, or on a review with more findings than you can track by hand.",
  phases: [
    { title: 'Triage', detail: 'one cheap agent: pull the review, diff since it, bucket findings', model: 'sonnet' },
    { title: 'Verify', detail: 'findings batched a few per agent, diffs pre-loaded; critical, high and unrated on the session model, the rest on sonnet' },
    { title: 'Hunt', detail: 'new defects, scoped to the fix delta only' },
    { title: 'Refute', detail: 'adversarial pass, opt-in or auto on high severity' },
    { title: 'Resolve', detail: 'confirm each fix on its thread, then close it — the residue is what is left', model: 'sonnet' },
  ],
}

// ---------------------------------------------------------------------------
// COST NOTES — written after two failed attempts, keep them in mind before
// "improving" this file:
//
//   v1 grouped findings by file and let each verifier explore freely. It cost
//   about as much as the original review, because an agent told to prove a
//   failure scenario can no longer occur, holding full tools, simply performs
//   a review. Grouping by file barely helped: a 33-file fix produced 6 groups
//   for 11 findings.
//
//   v2 "fixed" comment discovery by gathering every inline comment the reviewer
//   ever left on the PR. That re-verified 30 findings — including a dozen closed
//   in the first round and the human's own scratch notes — and hit 1.1M tokens,
//   MORE than a full review. Scope creep, not thoroughness.
//
//   What actually makes it cheap:
//   1. SCOPE. Only the newest substantive review's still-open findings. A
//      finding already closed in an earlier round is not re-litigated — and
//      "earlier round" means only that nothing in its file moved. An author
//      saying "fixed", or resolving the thread, is a CLAIM and gets verified;
//      trusting either is how this workflow once verified nothing at all.
//   2. NO DISCOVERY. Triage embeds the relevant diff hunks INTO each verifier's
//      prompt. A verifier that is handed the change usually needs zero tool
//      calls; one told to go find it spends twenty.
//   3. CHEAP MODEL WHERE A WRONG VERDICT IS CHEAP. Deciding "does this diff
//      close this finding" against a supplied diff is sonnet at low effort for
//      medium and low findings. Critical, high and unrated ones are ruled on by
//      the session model at high effort, because a wrong FIXED on them is the
//      expensive mistake (see the Verify phase). The adversarial pass keeps the
//      session model too.
//   4. BATCHING. Findings go several to an agent, because the diff is already
//      in the prompt and no file is re-read per finding.
//   5. OFF BY DEFAULT. `hunt` is a review of the delta and `adversarial` is a
//      second opinion — both are real work, neither is a re-check. Opt in.
//   6. A FLOOR. When the PR's own delta is small enough to read by hand — under
//      about 100k tokens, roughly 5,900 changed lines — `hunt` and the automatic
//      `refute` triggers are refused; triage and the verifiers still run. The
//      cheapest re-check of a small delta is not this workflow at all — it is
//      `git show`, and the description says so. v3's failure was not a cost bug in
//      the script: it was reaching for the script when four `git show` calls were
//      the answer, sized by the number of findings rather than by the delta.
//
//   Honest floor: verifying N findings against a delta costs at least reading
//   that delta once. This will not be 10x cheaper than a review. Aim for 3-4x.
// ---------------------------------------------------------------------------

// args can arrive as a real object or as a JSON-encoded string, depending on how
// the caller passed it. Taking a stringified object at face value means `pr`
// becomes the whole JSON blob and every other option is silently dropped — which
// is exactly how a run once ignored both reviewedSha and resolve without a word.
// Fail loudly on a malformed blob rather than half-running.
function parseArgs(a) {
  if (a && typeof a === 'object') return a
  const s = String(a || '').trim()
  if (s.startsWith('{')) {
    try {
      return JSON.parse(s)
    } catch (e) {
      throw new Error('pr-recheck: args looks like JSON but does not parse: ' + e.message)
    }
  }
  return { pr: s }
}
const input = parseArgs(args)
const PR = String(input.pr || '').trim()
const REVIEWED_SHA = input.reviewedSha ? String(input.reviewedSha) : ''
const HUNT = input.hunt === true
const ADVERSARIAL = input.adversarial === true
const PER_AGENT = Number(input.perAgent || 5)
// `agents` is the same cap name pr-review-lean takes, so one option caps either
// workflow. maxGroups stays as the explicit spelling.
const MAX_GROUPS = Number(input.maxGroups || input.agents || 3)
// Resolving a thread is a visible state change on someone else's PR, so it is
// opt-in, it only ever touches threads the reviewer authored, and it only fires
// on a FIXED verdict — never on PARTIALLY_FIXED, which still has an open half.
const RESOLVE = input.resolve === true

if (!PR) throw new Error('pr-recheck: pass a PR number, e.g. Workflow({name:"pr-recheck", args:"306"})')

const TRIAGE_SCHEMA = {
  type: 'object',
  properties: {
    repo: { type: 'string', description: 'owner/name' },
    prTitle: { type: 'string' },
    prState: { type: 'string' },
    reviewedSha: { type: 'string', description: 'commit the previous review was written against' },
    headSha: { type: 'string', description: 'current PR head' },
    branchMoved: { type: 'boolean' },
    fixCommits: {
      type: 'array',
      description: 'commits between reviewedSha and headSha, subject lines',
      items: { type: 'string' },
    },
    changedFiles: {
      type: 'array',
      description: "files the PR's OWN commits changed between reviewedSha and headSha — the list step 4 builds",
      items: { type: 'string' },
    },
    droppedResolvedThreads: {
      type: 'number',
      description: 'how many resolved threads step 5 dropped as closed in an earlier round',
    },
    ownDeltaLines: {
      type: ['number', 'null'],
      description:
        "insertions PLUS deletions across the PR's OWN commits only, excluding any base-branch merge in the window — the same scope the changed-file list uses. A single number, not prose. Null only if it genuinely cannot be determined; do not guess, and do not substitute the whole-window `git diff --shortstat`, which counts what a base merge brought in.",
    },
    fileDiffs: {
      type: 'array',
      description: 'the actual diff for each touched path that has a finding — embedded so verifiers need no discovery',
      items: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          diff: { type: 'string', description: 'git diff reviewedSha..headSha for this path, ~400 lines max' },
          truncated: { type: 'boolean' },
        },
        required: ['path', 'diff', 'truncated'],
      },
    },
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          commentId: { type: 'number' },
          path: { type: 'string' },
          line: { type: ['number', 'null'] },
          title: { type: 'string', description: 'first heading/bold line of the comment body' },
          severityHint: {
            type: 'string',
            enum: ['critical', 'high', 'medium', 'low', 'unknown'],
            description:
              "the severity the comment itself states, by an emoji or a word such as blocker, critical, high, major, medium, minor, low or nit. This repository's reviews label findings P0, P1 or P2 (the dev-pr-review skill): P0 is high, P1 medium, P2 low. 'unknown' when it states none — do not judge it from the content: this hint picks the model that verifies the finding, and an unrated one is verified at full strength.",
          },
          fileTouchedSinceReview: { type: 'boolean' },
          gist: { type: 'string', description: 'one sentence: what the finding claims is wrong' },
          authorClaim: {
            type: 'string',
            description:
              "the author's own account, in their words, of what they changed for this finding — empty when they said nothing. UNVERIFIED by definition: it is what the verifier must test the code against, never a reason to skip reading the code.",
          },
          claimsNoCodeChange: {
            type: 'boolean',
            description:
              'true only when the reply explicitly says no code was changed (a concession, a wont-fix, a by-design, a deferral). Ambiguous about whether code moved => false.',
          },
        },
        required: ['commentId', 'path', 'title', 'severityHint', 'fileTouchedSinceReview', 'gist'],
      },
    },
    authorReplies: {
      type: 'array',
      description: 'replies by anyone other than the reviewer, with the thread they answer',
      items: { type: 'string' },
    },
  },
  required: ['repo', 'reviewedSha', 'headSha', 'branchMoved', 'changedFiles', 'droppedResolvedThreads', 'findings'],
}

const VERDICT_SCHEMA = {
  type: 'object',
  properties: {
    results: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          commentId: { type: 'number' },
          title: { type: 'string' },
          status: {
            type: 'string',
            enum: ['FIXED', 'PARTIALLY_FIXED', 'NOT_FIXED', 'CANNOT_VERIFY'],
          },
          whatChanged: { type: 'string' },
          evidence: { type: 'string', description: 'verbatim code from the head ref' },
          residualRisk: { type: 'string', description: 'empty only if genuinely closed' },
        },
        required: ['commentId', 'title', 'status', 'whatChanged', 'evidence', 'residualRisk'],
      },
    },
  },
  required: ['results'],
}

const NEW_SCHEMA = {
  type: 'object',
  properties: {
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          file: { type: 'string' },
          line: { type: 'number' },
          severity: { type: 'string', enum: ['critical', 'high', 'medium', 'low'] },
          description: { type: 'string' },
          failureScenario: { type: 'string' },
          evidence: { type: 'string' },
        },
        required: ['title', 'file', 'severity', 'description', 'failureScenario', 'evidence'],
      },
    },
  },
  required: ['findings'],
}

// --------------------------------------------------------------- 1. Triage
phase('Triage')

const triage = await agent(
  [
    'You are doing the mechanical reconnaissance for a re-check of a code review. No judgement calls — gather facts.',
    '',
    'Repo root: the current working directory. PR number: ' + PR + '.',
    '',
    'Steps:',
    '1. `gh repo view --json nameWithOwner` and `gh pr view ' + PR + ' --json title,state,headRefOid,headRefName,baseRefName`.',
    '2. `gh api user --jq .login` to learn who "you" are.',
    '3. `gh api repos/<repo>/pulls/' + PR + '/reviews --paginate` — list every SUBMITTED review by that login. Identify the NEWEST SUBSTANTIVE one: the newest carrying more than one inline comment. A review holding a single comment is normally a threaded-reply wrapper, not a review pass. Its `commit_id` is the reviewed sha.' +
      (REVIEWED_SHA
        ? ' OVERRIDE: the caller supplied reviewedSha=' +
          REVIEWED_SHA +
          '. Use it as the sha AND scope the working set to the review whose `commit_id` equals it — that is the round the caller wants re-checked. Do not fall back to the newest review, whose findings were written against a later commit and would have nothing to compare against.'
        : ''),
    "4. The PR's own work since the review, which steps 5 and 6 decide from. `git fetch origin`, then use the range `--no-merges <reviewedSha>..<headSha> ^origin/<baseRefName>` for all three below. It keeps every commit the PR gained, a fix that arrived through a merge of another branch included (a suggestion committed on GitHub, a colleague's branch), and leaves out everything a base-branch merge brought in.",
    '   - fixCommits: `git log --oneline` with that range.',
    "   - ownDeltaLines: insertions PLUS deletions over those commits — `git log --pretty=%H` with that range, summing `git show --shortstat --format= <sha>` over them. Report a bare number. This decides whether the run sizes itself down, and the whole-window `git diff --shortstat <reviewedSha>..<headSha>` is NOT a substitute: a single base merge routinely puts tens of thousands of unrelated lines in that window, which would turn the sizing off exactly when the real fix is small. If you genuinely cannot determine it, report null rather than a guess.",
    "   - changedFiles, the list `fileTouchedSinceReview` and step 6 key on: `git log --name-only --pretty=format:%h` with that range. Counting a base merge's files makes every stale thread look freshly touched, which un-does the earlier-round filter exactly when the branch is noisy. A path touched ONLY by a base-branch merge is not on the list, and `fileTouchedSinceReview` is false for it.",
    '5. `gh api repos/<repo>/pulls/' + PR + '/comments --paginate` — ALWAYS --paginate, the default page is 30 and truncates silently. Before deciding anything below, read the PR conversation too: `gh api repos/<repo>/issues/' + PR + '/comments --paginate`, and the bodies of reviews by anyone other than you. A claim there that a specific finding was fixed counts exactly like a reply in that finding\'s own thread.',
    '   SCOPE, and this is where this workflow has gone wrong before in BOTH directions:',
    '   - Take the inline comments of that newest substantive review, PLUS any later standalone reply by the reviewer that restates a still-open finding. That is the working set.',
    '   - Do NOT sweep in every comment the reviewer ever left on this PR. A finding closed in an EARLIER round must not be re-litigated: it reads as NOT_FIXED because its fix predates the diff window. "Earlier round" has exactly one test here, the one the resolved-thread rule below spells out. A thread being resolved, or the author having had the last word, is NOT that test and never drops a finding on its own.',
    '   - AN AUTHOR SAYING "FIXED" IS A CLAIM, NOT A VERDICT — testing it is the single most important thing this workflow does. NEVER drop a thread because the author replied that they fixed, addressed or handled it. Keep it as a finding and put their account, in their words, in `authorClaim` — a separate field precisely so the verifier reads it as something to test rather than as a summary of the change. Leave `gist` as what the finding claims is wrong. This workflow has already shipped a partially-fixed accessibility defect by taking such a reply at face value.',
    '   - The ONLY author reply that removes a finding from the working set is one that explicitly claims NO code change — a concession, a "wont fix", a "by design", a deferral. Set `claimsNoCodeChange` true, list it under authorReplies, and it gets no verifier because there is nothing new to read. Ambiguous about whether code moved => keep it as a claim.',
    '   - Drop comments that are not findings at all: one-word notes, "same", "+1", pure questions.',
    '   - RESOLVED IS NOT EVIDENCE. Anyone can resolve a thread, including the author who just claimed to fix it, so resolution never settles a finding on its own. Drop a resolved thread ONLY when all three hold: it was opened before the review being re-checked, `fileTouchedSinceReview` is false for it, and nothing posted since that review claims a code change for it. Then nothing in its file moved and nobody says the fix went elsewhere, so its fix predates the round. A thread the review being re-checked opened is that round\'s finding however it was resolved, and a fresh claim of a change says the fix may sit in another file — keep both, the claim in `authorClaim`. Every other resolved thread is kept and verified exactly like an open one. Decide from the changed-file list step 4 built; deciding it from the comment text, the resolution date or who resolved it is the failure this rule exists to prevent. Read the flag from GraphQL and map by the databaseId of a comment in each thread:',
    '     gh api graphql -f query=\'query($o:String!,$r:String!,$n:Int!){repository(owner:$o,name:$r){pullRequest(number:$n){reviewThreads(first:100){nodes{isResolved comments(first:20){nodes{databaseId}}}}}}}\' -F o=<owner> -F r=<name> -F n=' + PR,
    '     Report how many you dropped for this reason in `droppedResolvedThreads`, so the saving is visible rather than looking like findings went missing.',
    '   - Collapse threads via `in_reply_to_id`: one finding per thread, represented by its NEWEST reviewer comment.',
    '   Sanity-check the count against the review\'s own comment count and say so if they disagree.',
    '6. For every DISTINCT path among the findings whose file was touched, capture `git diff <reviewedSha>..<headSha> -- <path>` and put it in fileDiffs, keyed by path. Truncate any single file to ~400 lines and mark it truncated. This is the whole point of the triage step: the verifiers are handed the change instead of going to look for it, which is what makes this cheap. Skip diffs for untouched files — nothing in them changed.',
    '7. For every inline comment: record its id, path, line, the first heading or bold line of its body as the title, a one-sentence gist of what it claims is wrong, its severityHint — the severity the comment states, else unknown (see that field) — and whether its `path` appears in the changed-file list.',
    '8. Collect any replies on those threads, and any PR-conversation comment from step 5 that speaks to a finding, written by someone OTHER than the reviewer — an author saying "wont fix" or "done" changes how a finding is read.',
    '',
    'Report exactly what you find. If the branch has not moved at all, say so via branchMoved=false and still fill in the findings list.',
  ].join('\n'),
  { label: 'triage', phase: 'Triage', schema: TRIAGE_SCHEMA, model: 'sonnet', effort: 'low' },
)

if (!triage) throw new Error('pr-recheck: triage failed, nothing to work from')

const findings = triage.findings || []

// Guard against the failure this workflow hit on its first run: triage followed
// "the newest review" into a single-comment reply wrapper and reported one
// finding for an eleven-comment review. Under-coverage is silent and reads
// exactly like good news, so make it loud instead.
// The regression this workflow shipped once: triage dropped all nine findings as
// "author says fixed / thread resolved" and the run reported quiet zeros. A review
// with comments can never legitimately reduce to zero findings, so say so loudly —
// and do not condition it on authorReplies, which a compliant triage leaves empty.
if (findings.length === 0) {
  log(
    'WARNING: triage returned ZERO findings for a review that had comments. Nothing will be verified, so this run establishes only what the author said. The known cause is dropping threads because the author replied "Fixed" or resolved them — both are claims, not verdicts. Re-run with an explicit reviewedSha and treat this run as having checked nothing.',
  )
}

if (findings.length <= 1) {
  log(
    'WARNING: triage found only ' +
      findings.length +
      ' finding(s). If the review visibly has more, comment discovery collapsed to a single reply wrapper — re-run with an explicit reviewedSha, and treat this run as incomplete.',
  )
}

// Free verdicts: a finding whose file nothing has touched since the review has no fix
// to read — unless the author says the fix landed in another file, which is a claim
// like any other and goes to a verifier. A fix often sits one call away from where the
// defect showed: a guard in the controller, a DTO default, a database constraint.
const claimsFixElsewhere = (f) => !f.fileTouchedSinceReview && Boolean(f.authorClaim) && !f.claimsNoCodeChange
const toVerify = findings.filter((f) => f.fileTouchedSinceReview || claimsFixElsewhere(f))
const untouched = findings.filter((f) => !toVerify.includes(f))
const claimedElsewhere = toVerify.filter(claimsFixElsewhere).length

log(
  findings.length +
    ' findings · ' +
    untouched.length +
    ' in untouched files (resolved free) · ' +
    toVerify.length +
    ' need verification' +
    (claimedElsewhere ? ' (' + claimedElsewhere + ' of them claimed fixed in another file)' : '') +
    ' · ' +
    (triage.droppedResolvedThreads || 0) +
    ' resolved thread(s) dropped as closed in an earlier round',
)

if (!triage.branchMoved) {
  log('Branch has not moved since the review — nothing was fixed.')
  return {
    pr: PR,
    repo: triage.repo,
    reviewedSha: triage.reviewedSha,
    headSha: triage.headSha,
    branchMoved: false,
    verdicts: findings.map((f) => ({
      commentId: f.commentId,
      title: f.title,
      status: 'NOT_FIXED',
      whatChanged: 'nothing — no commits since the review',
      evidence: '',
      residualRisk: f.gist,
    })),
    newDefects: [],
    authorReplies: triage.authorReplies || [],
    tally: { fixed: 0, partial: 0, notFixed: findings.length, cannotVerify: 0 },
    savings: 'branch unchanged — no verification agents spawned',
  }
}

// A delta small enough to read by hand gets no hunt and no automatic refute;
// `force` overrides both, and an explicit `adversarial` still runs. Triage and the
// verifiers run either way — four commits touching a few hundred lines is not work
// that a fleet finds anything extra in.
//
// This exists because the opposite happened: a re-check was launched at four
// commits of 472 lines, with `hunt` on, and the honest answer was four
// `git show` calls. Sizing by the number of FINDINGS is what let that through —
// four findings looked like four verifications, when what actually had to be read
// was one small diff. So the gate reads the DELTA, not the finding count.
//
// It cannot run before triage: the script orchestrates agents and cannot reach a
// shell itself, so the delta is not knowable until triage reports it. One cheap
// sonnet agent is therefore the irreducible floor, and that is accepted.
// It reads `ownDeltaLines`, the PR's own work, and never the whole-window figure.
// They are different numbers and only one of them means anything here: the window
// between two shas routinely contains a merge from the base branch, which this
// repo's own before-starting-work rule REQUIRES an author to make, and which
// triage's step 4 leaves out of every figure it reports for this reason. A single
// base merge can exceed this floor many times over on its own, so sizing off the
// unfiltered figure would turn the floor off precisely when a small fix arrives on
// a branch that has been kept up to date — the common case, not an edge one.
//
// Taking it as a number rather than parsing prose also removes a whole class of
// failure: a stat written "359 additions, 113 deletions" matched only the second
// half of the earlier regex and read a 472-line delta as 113.
const ownDeltaLines = typeof triage.ownDeltaLines === 'number' ? triage.ownDeltaLines : null
const deltaCommits = (triage.fixCommits || []).length
// A budget on how many TOKENS the delta is, not a count of its lines — the same
// conversion, the same constants and the same reasoning as the floor in
// pr-review-lean.js, whose comment carries the measurements. Workflow scripts are
// self-contained by design, so the two constants are duplicated rather than shared:
// changing one means changing the other, and this sentence is the only thing that
// says so.
//
// A line count was the wrong quantity in both files. What decides whether to spend
// agents is whether the delta still fits the session that is already loaded, and an
// agent's startup cost here is large, fixed, and unrelated to how big the delta is —
// measured at 201k-219k tokens before it reads anything, against a delta of a few
// hundred lines costing a few thousand. So the caller reading it is cheaper by more
// than an order of magnitude right up to the point the delta genuinely will not fit.
//
// The run that prompted the original floor — 4 commits, 22 files, 472 lines of the
// PR's own work, answered completely by four `git show` calls — is still well inside
// this, as it should be: the old 800 was calibrated to sit just above it, and the
// budget below sits far above it for the same reason it does in the sibling.
const TOKENS_PER_CHANGED_LINE = 17
const FLOOR_DELTA_TOKENS = 100_000
// The largest delta that still counts as readable by hand. Derived from the budget
// rather than declared, and `ceil - 1` because it is the last value that takes the
// floor, not the first that clears it.
const TINY_LINES = Math.ceil(FLOOR_DELTA_TOKENS / TOKENS_PER_CHANGED_LINE) - 1
// Null is unknown, and unknown is never read as small — an absent figure spends the
// agents rather than skipping work nobody asked to skip. Zero is a real answer and a
// small one: it means every commit in the window was a base merge, so none of the
// author's own work moved.
const tiny = ownDeltaLines !== null && ownDeltaLines >= 0 && ownDeltaLines <= TINY_LINES

// The floor governs the two OPTIONAL phases and nothing else. It deliberately does
// not touch verify grouping: batching already collapses five or fewer findings into
// one agent on its own, so forcing a single group changed nothing for the run that
// prompted this — and for a larger finding count it did something worse than
// nothing, removing the cap instead of lowering it and handing one low-effort agent
// twenty verdicts to produce, against COST NOTE 4.
//
// `hunt` is a review of the delta and `refute` is an adversarial second opinion at
// the session model with high effort — the priciest agent in the file. On a delta
// the caller can read in less time than either takes to start, both are refused.
// `force: true` overrides, and now genuinely overrides the whole floor rather than
// half of it, because the floor is these two things.
const FORCE = input.force === true
const huntEnabled = HUNT && (!tiny || FORCE)
// When tiny, only an explicit `adversarial: true` reaches Refute; the automatic
// triggers below (a few disputed verdicts, a high-severity new defect) do not fire
// on their own, since three still-open findings is an ordinary re-check outcome and
// would otherwise walk straight past the floor.
const refuteAutoAllowed = !tiny || FORCE

// Said in the RETURN and not only in a log line. `newDefects: []` after a refused
// hunt is byte-identical to a hunt that ran and found nothing, and a caller
// summarising from the return would report "no new defects were introduced" as a
// checked fact. This is the same guard `nothingVerified` already exists for.
// Only ever records what was ACTUALLY held back. The refute entry is pushed later,
// at the point the triggers are evaluated, because "refused" is only true if the
// pass would otherwise have fired — claiming it here would report a refusal on
// every tiny run, including the ones where nothing was disputed and refute was
// never going to run anyway.
const refusedByFloor = []
if (HUNT && !huntEnabled) refusedByFloor.push('hunt')

if (tiny) {
  log(
    'Own work in this delta is ' +
      ownDeltaLines +
      ' changed line(s) across ' +
      deltaCommits +
      ' commit(s) — about ' +
      Math.round((ownDeltaLines * TOKENS_PER_CHANGED_LINE) / 1000) +
      'k tokens, under the ' +
      Math.round(FLOOR_DELTA_TOKENS / 1000) +
      'k floor' +
      (HUNT && !huntEnabled ? ', so hunt is refused (pass force:true to insist)' : '') +
      '. A delta this size is usually cheaper to read with `git show` than to re-check with agents.',
  )
}

// --------------------------------------------------------------- 2. Verify
phase('Verify')

// Batch findings across a small fixed number of agents. Grouping by file was the
// v1 mistake: it scales agents with the PR's sprawl instead of with the work.
//
// Which model rules on a batch follows what a wrong FIXED would cost. It is reported
// as a fix, with resolve on it closes the thread, and the next re-check drops a
// closed thread whose file has not moved — so on a critical or high finding it is
// ruled on by the session model at high effort, and sonnet keeps the rest. An
// unrated finding counts as high, the same way an unknown delta size is never read
// as small above. The strong ones are sorted to the front, so tiering decides which
// model a batch runs on and never how many batches there are.
const STRONG_SEVERITIES = ['critical', 'high', 'unknown']
const needsStrongVerifier = (f) => STRONG_SEVERITIES.includes(f.severityHint)
// No model named on the strong tier: the agent inherits the session model.
const STRONG_TIER = { effort: 'high' }
const CHEAP_TIER = { model: 'sonnet', effort: 'low' }
const strongFirst = [...toVerify].sort((a, b) => Number(needsStrongVerifier(b)) - Number(needsStrongVerifier(a)))
const perAgent = Math.max(PER_AGENT, Math.ceil(toVerify.length / MAX_GROUPS))
const groups = []
for (let i = 0; i < strongFirst.length; i += perAgent) {
  const items = strongFirst.slice(i, i + perAgent)
  groups.push({ path: 'batch ' + (groups.length + 1), items, tier: items.some(needsStrongVerifier) ? STRONG_TIER : CHEAP_TIER })
}
const strongBatches = groups.filter((g) => g.tier === STRONG_TIER).length

const diffByPath = new Map((triage.fileDiffs || []).map((d) => [d.path, d]))
const diffFor = (p) => {
  const d = diffByPath.get(p)
  if (!d) return '(no diff captured for ' + p + ' — open it yourself if the finding needs it)'
  return d.diff + (d.truncated ? '\n… [diff truncated — open the file if the finding hinges on the rest]' : '')
}

log(
  groups.length +
    ' verifier(s) for ' +
    toVerify.length +
    ' findings, diffs pre-loaded into the prompts' +
    (strongBatches ? ' — ' + strongBatches + ' on the session model for critical, high or unrated findings' : ''),
)

const BASE_CTX = [
  'You are checking whether specific code-review findings were actually fixed.',
  '',
  'Repo root: the current working directory.',
  'Reviewed at: ' + triage.reviewedSha,
  'Current head: ' + triage.headSha,
  'Fix commits in between: ' + (triage.fixCommits || []).join(' | '),
  "The PR's own work since the review: " +
    (ownDeltaLines === null ? 'unknown' : ownDeltaLines) +
    ' changed lines in ' +
    (triage.changedFiles || []).length +
    ' files (anything a base-branch merge brought in is left out)',
  '',
  'Read with `git show ' + triage.headSha + ':<path>` and see the change with `git diff ' + triage.reviewedSha + '..' + triage.headSha + ' -- <path>`.',
  'Do NOT trust commit messages — they claim fixes that must be confirmed in code.',
  "Do NOT trust an author's reply either. Where a finding carries an authorClaim, that is the thing under test, not a shortcut past it: the claim tells you where to look and what they believe they did, and your job is to find the case it does not cover. A claim naming a mechanism (a field added, a label restored, a function extracted) is confirmed only by exercising the mechanism on every path the original finding covered — the plausible-looking half being present in the diff is not confirmation. The one defect this workflow ever let through was a tooltip that worked by mouse and not by keyboard, with the author reporting it verified.",
  'FIXED only if the original failure scenario can no longer occur. If the symptom is handled but an equivalent path stays open, that is PARTIALLY_FIXED and you must name the path.',
  'Quote real code from the head ref as evidence. Never paraphrase, never invent.',
  'Be willing to conclude FIXED — a re-check that never closes anything is as useless as one that closes everything.',
].join('\n')

const verified = await pipeline(groups, (g) =>
  agent(
    [
      BASE_CTX,
      '',
      'The change is reproduced below. In most cases it is enough to decide, and you should decide from it — only open a file when a finding genuinely turns on surrounding code the diff does not show. Do not re-derive the diff, do not re-run git log, do not survey the repository.',
      '',
      Array.from(new Set(g.items.filter((f) => f.fileTouchedSinceReview).map((f) => f.path)))
        .map((p) => '=== diff ' + triage.reviewedSha.slice(0, 8) + '..' + triage.headSha.slice(0, 8) + ' -- ' + p + ' ===\n' + diffFor(p))
        .join('\n\n'),
      '',
      '=== findings to rule on (one result object each, keyed by commentId) ===',
      g.items
        .map(
          (f) =>
            '- commentId ' + f.commentId + ' [' + f.severityHint + '] in ' + f.path + (f.line ? ':' + f.line : '') + ' — ' + f.title + ' — ' + f.gist +
            (f.authorClaim ? '\n    AUTHOR CLAIMS (unverified, this is what you must test): ' + f.authorClaim : '') +
            (claimsFixElsewhere(f)
              ? '\n    ' + f.path + ' is UNCHANGED since the review, so no diff of it is above: the claimed fix, if real, is in another file. Files the PR\'s own commits changed since the review: ' + ((triage.changedFiles || []).join(', ') || '(none)') + '. Read the one the claim points to with `git diff ' + triage.reviewedSha + '..' + triage.headSha + ' -- <path>` — the one look outside the supplied diff this finding needs.'
              : ''),
        )
        .join('\n'),
    ].join('\n'),
    { label: g.path, phase: 'Verify', schema: VERDICT_SCHEMA, ...g.tier },
  ),
)

// A verifier's verdicts count only for the findings it was handed, once each: a verdict
// filed under a neighbour's id would otherwise give that finding two statuses and could
// send its thread to be closed.
const results = []
let strayVerdicts = 0
verified.forEach((r, i) => {
  const handed = new Set(groups[i].items.map((f) => f.commentId))
  for (const v of (r && r.results) || []) {
    if (!handed.has(v.commentId) || results.some((x) => x.commentId === v.commentId)) strayVerdicts++
    else results.push(v)
  }
})
if (strayVerdicts) {
  log('WARNING: ' + strayVerdicts + ' verdict(s) named a finding their verifier was not given, or one already ruled on — ignored.')
}

// A verifier that died, or skipped a finding it was handed, must not make that finding
// vanish from the verdicts and the tally. The tiering puts every critical and high
// finding in the front batches, so one dead agent could otherwise drop all of them.
const NO_VERDICT = '(no verdict returned)'
const ruledOn = new Set(results.map((r) => r.commentId))
const unruled = toVerify.filter((f) => !ruledOn.has(f.commentId))
for (const f of unruled) {
  results.push({
    commentId: f.commentId,
    title: f.title,
    status: 'CANNOT_VERIFY',
    whatChanged: 'not checked — its verifier returned no verdict for it',
    evidence: NO_VERDICT,
    residualRisk: f.gist,
  })
}
if (unruled.length) {
  log('WARNING: ' + unruled.length + ' finding(s) got no verdict — their verifier failed or skipped them. Reported as CANNOT_VERIFY, neither fixed nor open.')
}
const ruledByAgent = results.length - unruled.length

// Findings with nothing to read get their free verdict without ever reaching an agent.
for (const f of untouched) {
  results.push({
    commentId: f.commentId,
    title: f.title,
    status: 'NOT_FIXED',
    whatChanged: 'nothing — ' + f.path + ' is not among the files changed since the review',
    evidence: '(resolved from the changed-file list, no agent spent)',
    residualRisk: f.gist,
  })
}

// --------------------------------------------------------------- 3. Hunt
phase('Hunt')

let newDefects = { findings: [] }
if (huntEnabled) {
  newDefects =
    (await agent(
      [
        BASE_CTX,
        '',
        'Different job: review the FIX DELTA ITSELF for defects it introduces — `git diff ' + triage.reviewedSha + '..' + triage.headSha + '`. Code written under review pressure is where new bugs land.',
        'Scope yourself to that delta. Do not re-review the whole PR.',
        '',
        'Look hardest at: a fix that changes a function signature or route contract without updating every caller, docs, or generated client; a guard added on one branch of a pair; a rewritten loop (off-by-one, non-advancing batch, rows skipped or done twice); error handling that now swallows a failure and reports success; and anything contradicting the repo\'s own contract docs.',
        '',
        'Report only defects you can prove with quoted code. An empty array is a valid and welcome answer.',
      ].join('\n'),
      { label: 'hunt-new', phase: 'Hunt', schema: NEW_SCHEMA },
    )) || { findings: [] }
}

// --------------------------------------------------------------- 4. Refute
const disputed = results.filter(
  (r) => (r.status === 'NOT_FIXED' || r.status === 'PARTIALLY_FIXED') && r.evidence.indexOf('no agent spent') === -1,
)
const highNew = (newDefects.findings || []).filter((f) => f.severity === 'critical' || f.severity === 'high')
// An explicit `adversarial: true` always runs. The two automatic triggers are held
// back under the floor: a few still-open findings is an ordinary re-check outcome,
// and letting it summon the session-model high-effort pass would walk straight past
// the sizing the caller just got.
const autoWouldFire = highNew.length > 0 || disputed.length > 2
const worthRefuting = ADVERSARIAL || (refuteAutoAllowed && autoWouldFire)
if (autoWouldFire && !refuteAutoAllowed && !ADVERSARIAL) refusedByFloor.push('refute')

let refutations = ''
if (worthRefuting && (disputed.length || highNew.length)) {
  phase('Refute')
  refutations =
    (await agent(
      [
        BASE_CTX,
        '',
        'You are the SKEPTIC. Assume the author DID fix these and the reviewer is wrong, until code proves otherwise. Default to refuted when the evidence is ambiguous. Hunt for compensating controls elsewhere — a guard in the controller, a DTO default, a frontend check, a database constraint — that make a claim moot.',
        '',
        'CLAIMS THAT A FINDING IS STILL OPEN:',
        JSON.stringify(disputed, null, 2),
        '',
        'ALLEGED NEW DEFECTS:',
        JSON.stringify(highNew, null, 2),
        '',
        'For each: the commentId or title, SURVIVES or REFUTED, and the specific code that decides it. Say plainly which reviewer claims should be withdrawn.',
      ].join('\n'),
      { label: 'refute', phase: 'Refute', effort: 'high' },
    )) || ''
} else if (disputed.length || highNew.length) {
  log(
    refusedByFloor.includes('refute')
      ? 'Adversarial pass held back by the floor — ' + disputed.length + ' disputed, ' + highNew.length + ' high/critical new. Pass {force:true} or {adversarial:true} to run it.'
      : 'Skipping the adversarial pass — ' + disputed.length + ' disputed, no high/critical new. Pass {adversarial:true} to force it.',
  )
}

// ------------------------------------------------------- 5. Resolve threads
//
// WHY THIS PHASE EXISTS. A finding whose thread is still open looks identical
// to a finding nobody looked at. Measured, not assumed: on a review where 16 of
// 17 inline threads were fixed, the single item the author missed was the only
// finding that had no thread of its own. Closing what is genuinely fixed is what
// makes the remainder impossible to overlook — by the author and by the next
// re-check, which scopes itself to still-open findings.
//
// Resolution is per-THREAD, and GitHub's REST comment id is not a thread id, so
// this has to go through GraphQL: pull the PR's reviewThreads, match each
// thread by the databaseId of a comment inside it, then resolveReviewThread on
// the matching node id. Only FIXED is resolved — PARTIALLY_FIXED and
// CANNOT_VERIFY stay open on purpose, because a half-closed finding that looks
// closed is worse than one that looks untouched.
// CONFIRM BEFORE CLOSING, always, and in that order. A thread that just goes
// quiet is ambiguous in the worst direction: the author cannot tell "verified
// against the code" from "reviewer waived it" or "misclick", and it hides
// whether anyone actually looked. So each thread gets a short reply naming what
// convinced us, and only then is it resolved. Reply first, resolve second — if
// the reply fails the thread stays open WITH the note, which is recoverable;
// resolving first and failing to comment is exactly the silent close this
// avoids. The two must not be separable, which is why they are one step and not
// a `comment` flag someone can forget to pass.
//
// Opt-in via {resolve:true}: this writes to someone else's PR, so it never fires by default.
const toResolve = results
  .filter((r) => r.status === 'FIXED' && r.evidence.indexOf('no agent spent') === -1)
  .map((r) => ({
    commentId: r.commentId,
    title: r.title,
    whatChanged: String(r.whatChanged || '').slice(0, 600),
    evidence: String(r.evidence || '').slice(0, 600),
    residualRisk: String(r.residualRisk || '').slice(0, 400),
  }))
let resolution = ''
if (RESOLVE && toResolve.length) {
  phase('Resolve')
  resolution =
    (await agent(
      [
        'Repo ' + triage.repo + ', PR #' + PR + '. Mechanical task, no judgement required. For each finding below: post a short confirmation reply on its thread, then resolve that thread. Nothing else.',
        '',
        'FINDINGS CONFIRMED FIXED (each has the comment databaseId of its thread, plus the verdict to report):',
        JSON.stringify(toResolve, null, 2),
        '',
        'FOR EACH ONE, IN THIS ORDER:',
        '1. Post the confirmation as a threaded reply (REST, `in_reply_to` is the comment id):',
        '   gh api repos/' + triage.repo + '/pulls/' + PR + '/comments --method POST -f body=<text> -F in_reply_to=<commentId>',
        '   The body: start with "**Verified fixed** in `' + triage.headSha.slice(0, 8) + '`." then one or two sentences from whatChanged saying what the author actually changed, and the decisive line from evidence in a fenced code block. Keep it under ~8 lines — it is a receipt, not a re-review. If residualRisk is non-empty, add a final line "Residual: …" so a narrower leftover is on the record even though the thread closes.',
        '   Write it as plain prose to the author. Do not thank them for every item, do not restate the original finding at length, do not add emoji headers.',
        '2. Only if that reply succeeded, resolve the thread. REST comment ids are not thread ids, so match via GraphQL first:',
        '   gh api graphql -f query=\'query($o:String!,$r:String!,$n:Int!){repository(owner:$o,name:$r){pullRequest(number:$n){reviewThreads(first:100){nodes{id isResolved comments(first:20){nodes{databaseId}}}}}}}\' -F o=<owner> -F r=<repo> -F n=' + PR,
        '   then: gh api graphql -f query=\'mutation($t:ID!){resolveReviewThread(input:{threadId:$t}){thread{isResolved}}}\' -F t=<threadId>',
        '   Skip the resolve for a thread already isResolved:true, but still post the reply if it has no confirmation on it.',
        '3. If the reply fails, LEAVE THE THREAD OPEN and report it. Never resolve a thread you could not comment on.',
        '',
        'Do not touch any thread not in the list. Do not change review state, do not approve, do not request changes, do not resolve anything else.',
        '',
        'Report: per finding, replied yes/no and resolved yes/no; then the totals, plus any comment id you could not match to a thread — an unmatched id means the finding was never anchored to a line, so say it explicitly or that item silently disappears from the record.',
      ].join('\n'),
      { label: 'confirm-and-resolve', phase: 'Resolve', model: 'sonnet', effort: 'low' },
    )) || ''
} else if (toResolve.length) {
  log(
    toResolve.length +
      ' thread(s) confirmed fixed, left open and unacknowledged — pass {resolve:true} to comment the confirmation and close them',
  )
}

const tally = {
  fixed: results.filter((r) => r.status === 'FIXED').length,
  partial: results.filter((r) => r.status === 'PARTIALLY_FIXED').length,
  notFixed: results.filter((r) => r.status === 'NOT_FIXED').length,
  cannotVerify: results.filter((r) => r.status === 'CANNOT_VERIFY').length,
}

log('Recheck done: ' + tally.fixed + ' fixed · ' + tally.partial + ' partial · ' + tally.notFixed + ' still open · ' + (newDefects.findings || []).length + ' new')

return {
  pr: PR,
  repo: triage.repo,
  prTitle: triage.prTitle,
  reviewedSha: triage.reviewedSha,
  headSha: triage.headSha,
  branchMoved: true,
  fixCommits: triage.fixCommits || [],
  verdicts: results,
  newDefects: newDefects.findings || [],
  authorReplies: triage.authorReplies || [],
  droppedResolvedThreads: triage.droppedResolvedThreads || 0,
  refutations,
  threadsConfirmedAndResolved: resolution || '(nothing was FIXED, so nothing was confirmed or resolved)',
  tally,
  nothingVerified:
    findings.length === 0 || (toVerify.length > 0 && ruledByAgent === 0)
      ? 'NOTHING WAS VERIFIED. No finding got a verdict from a verifier, so this run establishes only what the author said, never what the code does. Do not report these as fixes.'
      : undefined,
  ownDeltaLines,
  // In the return rather than only in a log line, because an empty `newDefects`
  // after a refused hunt is indistinguishable from a hunt that ran and found
  // nothing — and a caller summarising from this object would otherwise report
  // "no new defects were introduced" as something that had been checked.
  refusedByFloor: refusedByFloor.length
    ? 'This delta is ' +
      ownDeltaLines +
      " lines of the PR's own work, within the " +
      TINY_LINES +
      '-line floor, so these were NOT run and their absence proves nothing: ' +
      refusedByFloor.join(', ') +
      '. Read the delta with `git show` instead, or re-run with force:true.'
    : undefined,
  savings:
    untouched.length + ' of ' + findings.length + ' findings resolved from the changed-file list without an agent; ' +
    groups.length + ' verifier(s) for ' + toVerify.length + ' findings; adversarial pass ' + (refutations ? 'ran' : 'skipped'),
}
