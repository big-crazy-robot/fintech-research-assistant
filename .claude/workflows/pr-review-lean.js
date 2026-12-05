export const meta = {
  name: 'pr-review-lean',
  description: 'Cost-lean deep PR review: one shared scout brief, finders sized to the PR, verify only high findings',
  whenToUse:
    'Reviewing a LARGE GitHub pull request — one whose diff genuinely will not fit the session you already have loaded. The floor is a token budget, not a file or line count: under ~100k tokens of in-scope diff (roughly 6,000 changed lines) this workflow deliberately spawns nothing and hands back the pinned SHAs, the saved diff and the file inventory for you to read directly. A subagent pays a six-figure bootstrap before it reads anything, because it inherits the whole auto-loaded rules payload and tool schemas, and it pays the same whether the PR is 40 lines or 40,000 — so a fleet for an ordinary PR costs many times what reading it yourself does and reviews it worse; pass {force: true} to override. Tracker prose under management/ and generated clients are excluded before sizing, so a bug-fix batch is measured on its code alone. Pass the PR URL or number as args, or {pr, focus, skip, base, maxFinders, force}. maxFinders (alias: agents) caps the fleet further — but a cap is not a substitute for the floor: if the PR is small, the answer is no agents, not fewer.',
  phases: [
    { title: 'Scout', detail: 'cheap recon sizes the review from in-scope churn; under the floor it returns the diff and stops; a deep shared scout runs only if 3+ finders will read it' },
    { title: 'Review', detail: 'finders sized to changed lines and files (1-4, hygiene sweep on a cheap model)' },
    { title: 'Verify', detail: 'adversarial refutation of critical/high findings, skipped on tiny PRs' },
  ],
}

// ---------------------------------------------------------------------------
// Why this is cheaper than a flat fan-out (keep these invariants when editing):
//   1. Shared facts are gathered ONCE by the scout and pasted into every finder
//      prompt. In a flat fan-out each finder re-derives the file inventory, the
//      endpoint list, the migration check and the stale-symbol greps — that
//      duplication was ~1/3 of the spend.
//   2. The fleet is sized from CHANGED LINES AND FILE COUNT, measured by a cheap
//      recon agent before anything else is spent — not from a model's impression
//      of which "areas" the diff touches. Sizing by areas put four finders plus a
//      deep scout on a ten-file PR, because it touched a frontend and a backend
//      file. See planFor(). NOTE: planFor only ever runs ABOVE the floor — every
//      bucket it describes below ~5,900 changed lines is now unreachable on the
//      ordinary path, and the small/tiny buckets survive only for a forced run.
//      Read the floor block before changing them.
//   2b. The deep scout is SHARED reconnaissance, so it only runs when at least
//      three finders will read it. At one or two readers its repo-wide symbol
//      sweep and route inventory cost more than the duplication it prevents —
//      it was the single most expensive agent in the workflow.
//   3. Only critical/high findings are verified. Verifying every medium doubled
//      the verifier count for two refutations.
//   4. The hygiene sweep (stale refs, dead deps, doc drift, style) is grep-shaped
//      mechanical work and runs on a cheap model at low effort.
//   5. Finders are told to grep the saved diff and to open full files only when a
//      finding hinges on surrounding code, when a comment or commit message makes
//      a claim about code outside the diff, or to compare a new unit with one
//      existing sibling of its kind — which a diff cannot show, and which one
//      reviewer per side owns so no file is read twice. Speculative full-file
//      reads were the single biggest per-agent cost.
// ---------------------------------------------------------------------------

// args can arrive as a real object or as a JSON-encoded string. Taken at face value, a string
// blob becomes the PR reference and every option in it — `force` included — is silently dropped.
// Same parse as pr-recheck; workflow scripts cannot share code.
function parseArgs(a) {
  if (a && typeof a === 'object') return a
  const s = String(a || '').trim()
  if (s.startsWith('{')) {
    try {
      return JSON.parse(s)
    } catch (e) {
      throw new Error('pr-review-lean: args looks like JSON but does not parse: ' + e.message)
    }
  }
  return { pr: s }
}
const input = parseArgs(args)
const PR = String(input.pr || '').trim()
const FOCUS = input.focus || 'security, correctness, readability, code style'
const BASE_HINT = input.base ? String(input.base) : ''
// The default skip list decides the size of the whole review, because the fleet is sized from
// the churn that survives it. The tracker markdown is on it for that reason: every bug-fix PR in
// this repository carries a tracker entry per bug plus two regenerated index files, which on a
// typical batch is close to half the changed files — prose that carries no code finding and that
// nobody should be paying an agent to read. Measured on PR #671 as it stood at 893a03ce: 42
// changed files and 1155 changed lines gross, 24 files and 880 lines in scope. (Pinned to that
// SHA on purpose: the branch kept moving, and a figure quoted against a live PR reference stops
// being true the next time somebody pushes.) The drizzle-kit snapshots are on it for the same
// reason and weigh more: every migration PR carries two of about 6,500 lines, so #618 counted
// 13,138 lines for 4 hand-written ones.
//
// One glob per entry, before the dash: recon turns each into a git pathspec, whose `**` matches
// across folders. `gh pr diff --exclude` was tried and does not — it missed every snapshot.
//
// **It is the markdown, not the folder.** `management/` also holds `new.py` and
// `backlog_snapshot.py` — the tracker's own hand-written generators, which change regularly and
// are ordinary reviewable Python. A `management/**` glob swallowed them, so a PR whose real
// content was a fix to the entry generator would have counted as near-zero churn and been sent
// under the floor with nobody reading it at all.
const DEFAULT_SKIP = [
  'management/**/*.md — tracker entries and generated indexes: prose, not code. NOT management/*.py, which is hand-written and in scope',
  'management/logs/** — hook-written session audit transcripts, committed with the work: machine output, never reviewed',
  'management/**/attachments/** — tracker screenshots: binary, no lines to read',
  '**/migrations/**/meta/*.json — drizzle-kit schema snapshots and journal: generated',
  '<frontend>/src/api/endpoints/** — Orval-generated client',
  '<frontend>/src/api/models/** — Orval-generated client',
  '**/pnpm-lock.yaml — lock file',
  '**/package-lock.json — lock file',
  '**/uv.lock — lock file',
  '**/*.snap — test snapshots',
  '**/dist/** — build output',
  '**/build/** — build output',
]
// A caller's `skip` ADDS to the defaults rather than replacing them. Replacing was the earlier
// behaviour and it is a trap: passing one extra path to skip silently re-admitted the tracker
// prose and the generated client into the churn the fleet is sized from, which is the exact
// mistake this list exists to prevent — and the caller has no way to know they caused it.
const SKIP = input.skip ? [...DEFAULT_SKIP, ...[].concat(input.skip)] : DEFAULT_SKIP
// Tool-written baselines stay in the diff the reviewers read, because a grown baseline is itself a
// finding here, but stay out of the count, because a prune rewrites thousands of their lines: #385
// counted 6,197 in-scope lines, 4,825 of them baselines, and that alone would have bought a fleet.
const NOT_COUNTED = [
  '**/eslint-suppressions.json — lint suppression baselines',
  '.dependency-cruiser-known-violations.json — architecture baseline',
  'jscpd-baseline.json — duplication baseline',
  'knip-baseline.json — dead-code baseline',
  'spec-type-errors-baseline.json — spec type-check baseline',
]

// Recon is deliberately separate from the deep scout. It is the cheap, mechanical
// half — metadata, pinned SHAs, the saved diff, the per-file inventory, CI status —
// and it is what the fleet is SIZED from. Nothing here searches the repo.
const RECON_SCHEMA = {
  type: 'object',
  properties: {
    prRef: { type: 'string', description: 'Canonical PR URL or number actually reviewed' },
    title: { type: 'string' },
    author: { type: 'string' },
    baseRef: { type: 'string' },
    headSha: {
      type: 'string',
      description:
        'Immutable head commit SHA from git rev-parse. NEVER a branch ref: a branch moves mid-review, and an agent briefed with it silently reads a different revision than the one under review and reports findings that are already fixed.',
    },
    baseSha: { type: 'string', description: 'Immutable merge-base SHA from git merge-base' },
    additions: {
      type: 'number',
      description:
        'Added lines in IN-SCOPE files only — NOT the figure "gh pr view --json additions" gives, which counts every skipped path too. The fleet is sized from this number, so taking it from the PR-level total is what buys reviewers for prose nobody needs read.',
    },
    deletions: {
      type: 'number',
      description: 'Deleted lines in IN-SCOPE files only — same rule as additions above.',
    },
    changedFiles: { type: 'number', description: 'Count of IN-SCOPE files only — generated/vendored excluded' },
    diffPath: { type: 'string', description: 'Absolute path to the saved IN-SCOPE unified diff — skip-list paths left out' },
    fileInventory: { type: 'string', description: 'Compact per-file list with +add/-del, marking new and deleted files' },
    claimedIntent: { type: 'string', description: 'What the PR body/title claims the change is' },
    actualSummary: {
      type: 'string',
      description: 'What the diff verifiably does, in 3-8 bullets. Call out any gap vs claimedIntent.',
    },
    descriptionAccurate: { type: 'boolean' },
    areas: {
      type: 'array',
      items: { type: 'string' },
      description: 'Which areas the diff touches: backend, frontend, schema, python, infra, docs, tests, ci',
    },
    ciStatus: { type: 'string', description: 'gh pr checks in one or two lines: what fails, and the failing job name' },
    skipped: { type: 'array', items: { type: 'string' }, description: 'Paths excluded as generated/vendored' },
  },
  required: [
    'prRef',
    'title',
    'baseRef',
    'headSha',
    'baseSha',
    'additions',
    'deletions',
    'changedFiles',
    'diffPath',
    'fileInventory',
    'claimedIntent',
    'actualSummary',
    'descriptionAccurate',
    'areas',
    'ciStatus',
  ],
}

// The deep scout produces ONLY what recon cannot: the four fields below. It used to
// share a schema with the metadata gathering, and leaving those 17 optional slots in
// its tool schema is an open invitation to re-derive exactly what this split exists
// to stop it re-deriving.
const SCOUT_SCHEMA = {
  type: 'object',
  properties: {
    sharedFacts: {
      type: 'string',
      description:
        'The facts every reviewer would otherwise re-derive: route/endpoint inventory for touched controllers, schema-vs-migration status, test files added/deleted, config/env/dependency changes, i18n status of the edited area.',
    },
    removedSymbols: {
      type: 'array',
      items: { type: 'string' },
      description: 'Identifiers, endpoints, files, env vars and flags the PR deletes or renames away',
    },
    staleReferenceHits: {
      type: 'string',
      description:
        'One repo-wide search on the PR head per removed symbol: every surviving reference with file:line, plus the inverted case (a symbol the diff newly requires that a surviving file does not supply). Positive-control every empty result.',
    },
    riskHotspots: { type: 'array', items: { type: 'string' }, description: 'Where reviewers should look first, and why' },
  },
  required: ['sharedFacts', 'removedSymbols', 'staleReferenceHits', 'riskHotspots'],
}

const FINDINGS_SCHEMA = {
  type: 'object',
  properties: {
    findings: {
      type: 'array',
      maxItems: 10,
      items: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'One line, states the defect (not the area)' },
          file: { type: 'string', description: 'Repo-relative path' },
          line: { type: 'number', description: 'Line in the file on the PR head' },
          severity: { type: 'string', enum: ['critical', 'high', 'medium', 'low', 'info'] },
          category: { type: 'string' },
          description: { type: 'string', description: 'What is wrong and what to do about it' },
          failureScenario: { type: 'string', description: 'Concrete inputs or state that produce the bad outcome' },
          evidence: { type: 'string', description: 'Quoted code or command output that proves it' },
        },
        required: ['title', 'file', 'severity', 'category', 'description', 'failureScenario', 'evidence'],
      },
    },
  },
  required: ['findings'],
}

const VERDICTS_SCHEMA = {
  type: 'object',
  properties: {
    verdicts: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Copy the finding title EXACTLY so results can be joined' },
          verdict: { type: 'string', enum: ['CONFIRMED', 'PLAUSIBLE', 'REFUTED', 'DUPLICATE'] },
          severity: { type: 'string', enum: ['critical', 'high', 'medium', 'low', 'info'] },
          notes: { type: 'string', description: 'What you reproduced, or the counter-evidence that kills it' },
        },
        required: ['title', 'verdict', 'severity', 'notes'],
      },
    },
  },
  required: ['verdicts'],
}

// --- Phase 1: cheap recon, size from it, and only then decide on a deep scout
//
// The deep scout is shared reconnaissance: its value is that N finders don't each
// re-derive it. At N=1 that value is zero and at N=2 it is marginal, while its cost
// (a repo-wide symbol sweep plus a route inventory) is the single most expensive
// agent in the workflow. So it is now gated on the fleet actually being large
// enough to amortise it, and the fleet is sized from real churn numbers that recon
// gets from two gh calls — not from a model's impression of which "areas" a diff
// touches, which put four agents on a ten-file PR.
// ---------------------------------------------------------------------------

phase('Scout')

const target = PR
  ? 'Review target: pull request ' + PR + '.'
  : 'No PR was named. Resolve the pull request for the CURRENT branch (gh pr view --json ... with no argument, or gh pr list --head "$(git branch --show-current)"). If there is no PR, say so in actualSummary and report zero changed files.'

const recon = await agent(
  `You are RECON for a code review. You gather the mechanical facts and NOTHING ELSE. You do not review, you do not search the repository, you do not build route inventories. A later agent may do that; your job is to be fast and cheap, because the size of this whole review is decided from your numbers.

${target}
${BASE_HINT ? 'Base branch hint: ' + BASE_HINT : ''}

DO EXACTLY THIS, IN ORDER, AND STOP:
1. gh pr view <ref> --json title,body,author,baseRefName,headRefName,state
2. Pin the revision: git fetch origin <baseRefName> <headRefName> — both, because the merge-base is only right against a current base — then git rev-parse origin/<headRefName> for headSha and git merge-base origin/<baseRefName> origin/<headRefName> for baseSha. Report both SHAs, never branch names — every later agent reads code at these SHAs, and a branch that moves mid-review makes an agent report a finding that is already fixed.
3. Turn every entry of this skip list into an exclude pathspec written ':(exclude,glob)<glob>' — the glob is the entry up to its first " — ", or the whole entry when it has none: ${SKIP.join(' · ')}
   Save the IN-SCOPE diff and report its absolute path in diffPath: git diff <baseSha> <headSha> -- . <every exclude pathspec> > <path under the session scratchpad or /tmp>
4. fileInventory: the same command with --numstat in place of the redirect — one row per file: added, deleted, path — compact, with new and deleted files marked (--summary on the same command shows them); do not open the files. "skipped" lists what the excludes removed: git diff --name-only <baseSha> <headSha>, minus those rows.
   Count from that command once more with one further exclude pathspec per entry of this list — tool-written baselines, kept in the saved diff but not counted: ${NOT_COUNTED.join(' · ')}. changedFiles is its number of rows; additions and deletions are its two column sums (a binary file shows "-" and counts 0).
   A PR that is 2 hand-written files plus 40 regenerated client files is a 2-file PR, and sizing it as 42 is what buys a fleet nobody needed.
5. gh pr checks <ref> — report the result in ciStatus in one or two lines. If something fails, name the failing job and, if one command gets it, the first error line from its log. This is the cheapest high-value fact in the whole review: a red pipeline is a finding on its own and it tells the reviewers where to look.
6. Read the SAVED DIFF (not the PR body) and write actualSummary in 3-8 bullets. Then compare it against what the body claims and set descriptionAccurate. A PR body that misdescribes its own change — including a test plan claiming checks that were not run — is itself a review finding; say so plainly.
7. areas: which of backend, frontend, schema, python, infra, docs, tests, ci the diff touches.

Budget: aim for under 12 tool calls. Do not open source files. Do not grep the repository. Do not look for defects.`,
  // Recon is pure metadata gathering — a few gh and git commands into a JSON schema, no repo
  // search and no judgement — so it runs on the cheap model like the hygiene sweep.
  // It inherited the session model until now, which on an Opus session made the
  // cheapest stage of the workflow the most expensive agent in it.
  { label: 'recon', phase: 'Scout', schema: RECON_SCHEMA, model: 'sonnet', effort: 'low' },
)

if (!recon) {
  log('Recon failed — nothing to review. Aborting.')
  return { error: 'recon failed', verified: [], minor: [] }
}

// --- Size the fleet from churn and file count, before spending anything else --
//
// Thresholds are deliberately blunt and stated in the two numbers a human would
// use. The previous version sized by "areas", so any PR touching both a frontend
// and a backend file got the full four-finder fleet plus the deep scout — five
// agents for ten files. Churn is what actually predicts how much there is to find.

const CHURN = (recon.additions || 0) + (recon.deletions || 0)
const FILES = recon.changedFiles || 0

// --- The floor: below this, agents are the wrong tool and the workflow says so ---
//
// A review is agents only when there is more to read than one session can hold. Below this
// there is not: the calling session reads the saved diff directly, faster and for a fraction of
// the tokens, and it can run the code while it reads — which is what actually settles a finding.
// Recon has already done the expensive part (pinned SHAs, the saved diff, the file inventory, CI
// status), so this hands that back rather than throwing it away.
//
// Measured, and this is why the floor exists at all: PR #671 at 24 in-scope files and 880 lines
// was launched twice, the second time capped at two reviewers, and burnt 727k tokens reaching
// one of three phases before it was killed. Reading the same diff directly found a P0 — a
// browser-disconnect signal bound to the request instead of the response, which aborts every
// chat turn before the upstream call opens — in about ten minutes, and proved it with a
// twenty-line probe no agent in the fleet would have written.
//
// That case was first answered with a line floor of 1200; the paragraphs below replace it with a
// token budget. The #671 measurement is kept as the evidence that reading directly beats a fleet,
// not because it sets the number.
//
// `force: true` overrides, for the case where the caller wants the fan-out anyway.
//
// --- Why the floor counts tokens rather than lines ---
//
// The line floor was the wrong quantity, and PR #687 is the measurement that says so. 1607
// in-scope changed lines across 30 files cleared a 1200-line floor, six agents launched, and the
// run burnt ~1.5M tokens. None of it went on the PR: peak context was 231k–267k per agent while
// the largest single tool result any of them received was 54KB. They spent it on *existing*.
//
// A subagent inherits this repository's auto-loaded instructions — everything in `.claude/rules/`,
// which was ~123k tokens on its own at the time of that run — plus the full tool schemas and the
// MCP server instructions. So an agent's cost is fixed and paid before it reads a line, and it is
// the same whether the PR is 40 lines or 40,000. Fleet cost is `agents × bootstrap`, a constant
// the PR size does not enter. Sizing the fleet from churn was sizing the wrong side of the trade.
//
// **The rules were then split and the bootstrap barely moved — which is the useful measurement.**
// The always-loaded payload went from ~123k to ~34k tokens on disk (the endpoint catalogue, the
// tracker and the code-quality mechanics became description-loaded skills). Agent startup context,
// measured the same way on both sides — the first request of a run — went from 204,614–219,375
// across the six fleet agents to 201,390 for a change-reviewer afterwards. Roughly 10k, against a
// 90k cut to the rules.
//
// So an agent's startup is NOT mostly project instructions. It is the tool schemas, the MCP server
// instructions and the skill roster, and none of those shrink when a rule does — the split even
// adds three skills to the roster every agent is shown. Cutting the rules is worth doing for the
// main session, which does carry them; it is close to worthless as a way to make agents cheap.
//
// The diff, meanwhile, is cheap and its cost IS proportional: measured on #687, an in-scope
// changed line is ~17 tokens of diff text (28k tokens for 1607 lines). So reading that PR inline
// cost about a fifth of ONE agent even at the reduced bootstrap, against the six that were spawned.
//
// Which makes the real question not "is this PR big" but "does this diff still fit the session
// that is already loaded". Under that, agents lose on every axis at once — cost, latency, and the
// quality that comes of one mind holding the whole path while it runs the code. So the floor is a
// budget for the diff, and only a diff that genuinely will not fit buys a fleet.
const TOKENS_PER_CHANGED_LINE = 17
const FLOOR_DIFF_TOKENS = 100_000
const DIFF_TOKENS = CHURN * TOKENS_PER_CHANGED_LINE
// The largest churn that still takes the floor. `Math.round` happened to equal it at 100k/17 and
// is off by one for almost any other pair — and these constants are meant to be retuned, so the
// published figure has to follow from the comparison rather than approximate it.
const FLOOR_LINES = Math.ceil(FLOOR_DIFF_TOKENS / TOKENS_PER_CHANGED_LINE) - 1
// One guard on the guard. `CHURN` is a number an LLM reported, and the floor turns a miscount into
// a worse outcome than plain mis-sizing would: an under-report can now mean nobody reads the PR at
// all. Many files carrying almost no lines between them is the shape a bad count takes, so that
// combination declines to take the floor and gets one reviewer plus the hygiene sweep — the worst
// case is a reviewer too many rather than none.
const CHURN_LOOKS_MISCOUNTED = FILES > 8 && CHURN < FILES * 4
if (CHURN_LOOKS_MISCOUNTED) {
  log(
    'Not applying the floor: recon reports ' + CHURN + ' changed lines across ' + FILES +
      ' files, which is too little churn for that many files to be believable. One reviewer and the hygiene sweep read it instead, with verification on.',
  )
}

// What the sibling comparison covers — read by the floor's hand-back below and by each reviewer
// that owns a side of the stack, so the two cannot drift apart.
const UNIT_KINDS = 'a repository, adapter, service, controller, guard, worker, migration, hook, page, component'
const BUILD_ASPECTS = 'the base class, the port or interface implemented, the folder, how it is registered or injected, the naming'
if (!input.force && !CHURN_LOOKS_MISCOUNTED && DIFF_TOKENS < FLOOR_DIFF_TOKENS) {
  log(
    'Floor: ' + CHURN + ' in-scope changed lines across ' + FILES + ' files is about ' +
      Math.round(DIFF_TOKENS / 1000) + 'k tokens of diff, under the ' +
      Math.round(FLOOR_DIFF_TOKENS / 1000) + 'k budget — and one agent here pays a six-figure ' +
      'bootstrap before it reads anything. Reading this directly is the cheaper AND the better ' +
      'review. Spawning no reviewers.',
  )
  return {
    reviewed: false,
    // Recon reports zero in-scope files both when every change is on the skip list and when no
    // pull request was found — actualSummary says which.
    reason: FILES === 0 ? 'nothing_in_scope' : 'below_fan_out_floor',
    instruction:
      'Read the saved diff yourself, in execution order, and run the changed path where you can. For each new class, module or file of a kind the repository already has (' + UNIT_KINDS + '), open one existing sibling of the same kind and compare ' + BUILD_ASPECTS + ' — the diff cannot show that. Everything the fleet would have started from is below. Do NOT re-run this workflow hoping for a smaller fleet — that is the same mistake one size down. The ONE reason to re-run is with {force: true}, and only if the saved diff turns out to be materially larger than the ' + CHURN + ' changed lines recon reported: that figure is a number a model produced, this floor is the only thing resting on it, and an under-report is the single way this path can leave a large PR read by nobody. Check the diff against it before you trust it.',
    inScopeChangedLines: CHURN,
    inScopeChangedFiles: FILES,
    floorEquivalentLines: FLOOR_LINES,
    // What the decision was actually made on, so a caller arguing with the floor argues with the
    // budget rather than with a line count that no longer drives anything.
    estimatedDiffTokens: DIFF_TOKENS,
    floorDiffTokens: FLOOR_DIFF_TOKENS,
    // Same field names the normal path returns, so a consumer reading `blockers` gets an empty
    // array here rather than `undefined` — which is indistinguishable at a glance from "reviewed
    // and found nothing". `reviewed: false` is the field that actually says no review happened.
    pr: recon.prRef,
    title: recon.title,
    skippedPaths: recon.skipped || SKIP,
    headSha: recon.headSha,
    baseSha: recon.baseSha,
    diffPath: recon.diffPath,
    fileInventory: recon.fileInventory,
    claimedIntent: recon.claimedIntent,
    actualSummary: recon.actualSummary,
    descriptionAccurate: recon.descriptionAccurate,
    ciStatus: recon.ciStatus,
    blockers: [],
    minor: [],
    refuted: [],
    findersRun: [],
  }
}

function planFor(files, churn) {
  // Churn alone decides the tiny bucket. An earlier version also let a low FILE
  // count qualify on its own (files <= 4 || churn <= 150), which meant a complete
  // rewrite of two files — 3000 changed lines — was graded tiny: one reviewer, no
  // deep scout, and verification switched off, so a critical finding in it came
  // back UNVERIFIED. That is the exact defect this whole change exists to remove,
  // reintroduced one line below the comment saying churn is what predicts how much
  // there is to find. Few files is a reason to skip the DIMENSIONAL split, never a
  // reason to skip reading.
  if (churn <= 150) {
    return { name: 'tiny', finders: ['combined'], deep: false, verify: false }
  }
  if (files <= 15 && churn <= 1000) {
    return { name: 'small', finders: ['combined', 'hygiene'], deep: false, verify: true }
  }
  // Concentrated: a lot of churn in a handful of files is a depth problem, not a
  // breadth one. Dimensional reviewers would each be handed the same few files, so
  // one reviewer reads it end to end — but verification stays ON, which is what the
  // tiny bucket above must never be allowed to cover.
  if (files <= 6 && churn <= 3000) {
    return { name: 'concentrated', finders: ['combined', 'hygiene'], deep: false, verify: true }
  }
  if (files <= 40 && churn <= 3000) {
    return { name: 'medium', finders: ['security', 'server', 'client', 'hygiene'], deep: true, verify: true }
  }
  return { name: 'large', finders: ['security', 'server', 'client', 'hygiene'], deep: true, verify: true }
}

// A churn figure the guard declined to trust cannot pick the plan either: planFor reads a near-zero
// count as `tiny`, with verification off, and anything past 40 files as the four-finder `large`
// plan whatever the churn. One reviewer reads it, with the hygiene sweep and verification on.
const plan = CHURN_LOOKS_MISCOUNTED
  ? { name: 'untrusted-size', finders: ['combined', 'hygiene'], deep: false, verify: true }
  : planFor(FILES, CHURN)

// A medium PR that touches only one side of the stack does not need both side finders.
if (plan.deep) {
  const areas = (recon.areas || []).map((a) => String(a).toLowerCase()).join(' ')
  const touches = (...names) => names.some((n) => areas.includes(n))
  if (!touches('frontend', 'client', 'ui', 'react', 'web')) plan.finders = plan.finders.filter((k) => k !== 'client')
  if (!touches('backend', 'schema', 'db', 'python', 'llm', 'api', 'server', 'infra', 'migration'))
    plan.finders = plan.finders.filter((k) => k !== 'server')
}

// Caller cap wins over the computed plan, and trims from the most specialised end:
// one reviewer over the whole diff beats two reviewers over half of it each.
const MAX_FINDERS = Number(input.maxFinders || input.agents || 0)
if (MAX_FINDERS > 0 && plan.finders.length > MAX_FINDERS) {
  const before = plan.finders.join(', ')
  if (MAX_FINDERS === 1) plan.finders = ['combined']
  else if (MAX_FINDERS === 2) plan.finders = ['combined', 'hygiene']
  else {
    // Trim the dimensional reviewers and KEEP the hygiene sweep: it is the cheap one
    // (cheap model, low effort) and it owns stale references and project conventions,
    // which nothing else covers. A plain slice dropped it first, because it sorts last.
    const dimensional = plan.finders.filter((k) => k !== 'hygiene')
    plan.finders = plan.finders.includes('hygiene')
      ? [...dimensional.slice(0, MAX_FINDERS - 1), 'hygiene']
      : dimensional.slice(0, MAX_FINDERS)
  }
  log('Caller capped the fleet at ' + MAX_FINDERS + ' — running ' + plan.finders.join(' + ') + ' (plan was: ' + before + ')')
}

// The deep scout only earns its keep when several finders each read it. This is the
// ONE place that decides it — the cap above used to switch it off as well, so a cap
// of exactly 3 killed the scout while logging "not shared by enough readers" next to
// a fleet of 3, which is the number this line calls enough.
if (plan.deep && plan.finders.length < 3) plan.deep = false

log(
  'Recon: ' +
    FILES +
    ' in-scope files, ' +
    CHURN +
    ' changed lines → ' +
    plan.name +
    ' → ' +
    plan.finders.length +
    ' finder(s): ' +
    plan.finders.join(' + ') +
    (plan.deep ? ' + deep scout' : ', no deep scout (would not be shared by enough readers)') +
    (recon.descriptionAccurate ? '' : ' — PR description does NOT match the diff'),
)

// --- The deep scout, only when the plan asked for it -------------------------

let scoutBrief = null
if (plan.deep) {
  scoutBrief = await agent(
    `You are the SCOUT for a code review. Several reviewers follow you and your output is pasted verbatim into every one of their prompts, so you gather ONCE what each of them would otherwise re-derive. You do not report defects yourself.

The mechanical facts are already gathered — do NOT repeat any of this work:
PR ${recon.prRef} — "${recon.title}". Base ${recon.baseRef}. Head ${recon.headSha}, merge-base ${recon.baseSha}.
${recon.additions} added / ${recon.deletions} deleted across ${recon.changedFiles} in-scope files. CI: ${recon.ciStatus}
The unified diff is already saved at ${recon.diffPath} — grep it, do not re-fetch it.
What the diff does: ${recon.actualSummary}

PRODUCE ONLY THESE FOUR THINGS:
1. sharedFacts — what each reviewer would otherwise look up independently:
   - For every touched controller/router: the full route inventory on the head (method, path, auth/guard decorators).
   - If any ORM schema/model file changed: does the PR contain matching migration files? Check the migrations directory and the ORM's tracked snapshot on both refs and state plainly whether they agree. The two independent chains here are the TypeScript Drizzle chain under libs/persistence and the Python Alembic chain under <llm-service>.
   - Test files added, changed, deleted (deleted coverage matters).
   - Config, env-var, feature-flag and dependency changes.
   - Localisation in one line: "no i18n in repo", "i18n present, this area uses it", or "i18n present, this area does not (N of M sibling files use it)". One grep for the dependency and one for its hook across the edited directory is enough.
2. removedSymbols — everything this PR deletes or renames away: identifiers, endpoints, routes, files, env vars, feature flags, DB columns, dependencies.
3. staleReferenceHits — ONE repo-wide search on ${recon.headSha} per removed symbol, reporting every surviving reference with file:line. Search source, tests, docs, infra, CI, agent rules and skills, seeds and fixtures. Positive-control each search that comes back empty: run the same search for a symbol you know survives, so "no hits" is distinguishable from a search that never worked.
   Also run it INVERTED: a symbol the diff newly requires that some surviving file does not supply — a mock factory missing a newly-used export is the classic one, and it is usually the reason CI is red.
4. riskHotspots — where the real risk sits and why, so reviewers start there.

Read code at ${recon.headSha} with git show / git grep. Prefer grep over opening files. Do not review.`,
    { label: 'scout', phase: 'Scout', schema: SCOUT_SCHEMA, effort: 'medium' },
  )
}

// One brief the finders read, whether or not a deep scout ran.
const brief = {
  ...recon,
  sizeClass: plan.name,
  sharedFacts: scoutBrief
    ? scoutBrief.sharedFacts
    : 'No deep scout ran — you are one of at most two reviewers on this PR, so there was nothing to share. CI status: ' +
      recon.ciStatus +
      '\nDerive what you need yourself, with targeted greps on the head SHA. Do not audit the whole repository.',
  removedSymbols: scoutBrief ? scoutBrief.removedSymbols : [],
  staleReferenceHits: scoutBrief
    ? scoutBrief.staleReferenceHits
    : 'Not pre-gathered. If this PR removes or renames anything, grep the head SHA for it yourself — and positive-control any search that returns nothing, so an empty result is not mistaken for a clean one.',
  riskHotspots: scoutBrief ? scoutBrief.riskHotspots : [],
}

// --- Shared preamble: the whole point is that this is paid for once ---------

const PREAMBLE = `You are reviewing a pull request. Requested focus: ${FOCUS}.

=== SHARED BRIEF (already gathered — do NOT re-derive any of it) ===
PR: ${brief.prRef} — "${brief.title}"${brief.author ? ' by ' + brief.author : ''}
Base: ${brief.baseRef} · Head commit (use with git show): ${brief.headSha} · Merge-base: ${brief.baseSha}
These are pinned SHAs. Read code at them, never at a branch name — a branch can move while you work.
Size: ${brief.additions || '?'} added / ${brief.deletions || '?'} deleted across ${brief.changedFiles || '?'} files (${brief.sizeClass})

WHAT THE AUTHOR CLAIMS:
${brief.claimedIntent}

WHAT THE DIFF ACTUALLY DOES:
${brief.actualSummary}
Description matches the diff: ${brief.descriptionAccurate ? 'yes' : 'NO — treat the description as unreliable'}

FILE INVENTORY:
${brief.fileInventory}

SHARED FACTS (route inventories, schema-vs-migration status, test changes, config/deps):
${brief.sharedFacts}

SYMBOLS THIS PR REMOVES: ${(brief.removedSymbols || []).join(', ') || '(none)'}

RISK HOTSPOTS: ${(brief.riskHotspots || []).join(' · ') || '(none flagged)'}

OUT OF SCOPE (generated/vendored — no style or readability findings here): ${(brief.skipped || SKIP).join(' · ')}
=== END SHARED BRIEF ===

HOW TO WORK (this matters — a previous version of this review cost 3x more by ignoring it):
- The in-scope unified diff (skip-list paths left out) is saved at ${brief.diffPath}. GREP it for what you need; read it in chunks. The diff is the review scope.
- Open a full file with "git show ${brief.headSha}:<path>" ONLY when a finding genuinely hinges on code you cannot see in the diff. That includes code a comment, a suppression or a commit message makes a claim about (a vendor client that "forwards" an option, a base class that "handles" a case): the claim is something to check in that code, not evidence to cite. It also includes the sibling comparison your scope below may give you. Do not read files speculatively.
- Compare against the base with "git show ${brief.baseSha}:<path>" when you need to know what a hunk replaced. State provenance on every finding: introduced by this PR, or pre-existing and merely touched. Without it a pre-existing condition gets graded as a blocker and the author cannot tell what is actually theirs to fix here.
- Search the head commit directly instead of checking out: git grep <pattern> ${brief.headSha} -- <path>
- Quote the whole ref when a shell variable is involved: git show "$SHA:<path>". In zsh an unquoted $VAR:a is eaten by a path modifier and the command fails confusingly.
- Do not re-derive anything in the shared brief above. If you catch yourself running the scout's commands again, stop.
- Aim for under 20 tool calls. Depth means following one real defect to proof, not breadth of reading.

STRUCTURE AND DUPLICATION (owned by the dimension whose files carry it — see your own scope below):
- DESCRIBING A STRUCTURE IS NOT REVIEWING IT. The moment you write a neutral sentence about the shape of the change ("one helper per table", "a function per row", "a new wrapper component"), stop and put three questions to that shape: can it be called by a test, does it re-run per item per render, and is there a second near-identical copy that will drift on the first edit? A structure summarised in a review is a structure nobody graded.
- Logic placed where nothing can reach it: a long imperative block or an inline self-invoking function embedded in markup, a body with no name for a test to call.
- THE SAME USER-VISIBLE STRING IN MORE THAN ONE FILE. Not literals in general: a route path declared once and used at its call site is fine, and a value plus the test asserting it is fine. What to report is one label, message or key spelled out in two or more places, which now has two or more sources of truth.
- Localisation: take the repo's i18n status from SHARED FACTS above — do not go looking for it yourself. New user-visible strings that match what the edited area already does are NOT a defect and are not worth a finding; whether an area should be translated at all is a product decision, never a defect. Only the duplication above is.
- Everything in this section is a maintenance finding: low or info, and the failure scenario is the future edit that breaks one copy and not the other. Never critical or high.

WHAT TO REPORT:
- Only defects and risks you can evidence, each with a concrete failure scenario: specific inputs or state, and the wrong outcome that follows.
- No praise, no summary of the change, no speculation without a failure path. An empty findings array is a valid and respected answer.
- Severity: critical = data loss, auth bypass, or production breakage on merge. high = must fix before merge. medium = should fix. low/info = cleanup.
- Deduplicate within your own report: one finding per root cause, not per affected line.`

// A diff shows what changed, never whether it matches how this codebase already builds that
// kind of thing: a new repository that skips the base class, the port and the folder its
// siblings share reads as an ordinary addition. So the reviewer who owns a file's side
// compares each new unit with one existing sibling, and only that reviewer, so no file is
// read twice. The hygiene sweep checks the written rules and is told this is not its job.
const siblingCheck = (scope) =>
  `NEW UNITS AGAINST THEIR SIBLINGS — yours for ${scope}. For each new class, module or file of a kind this repository already has (${UNIT_KINDS}), open ONE existing sibling of the same kind — same folder first, then the nearest — at ${brief.headSha}, and compare how the two are built: ${BUILD_ASPECTS}. New units of one kind in one folder share a single sibling read, and these reads sit outside the tool-call aim above. Each difference is a finding unless the sibling is the outlier; git log on both paths shows which way the codebase is moving. Grade it by what the difference breaks, not as structure: a repository that cannot join its caller's transaction is a correctness finding.`

// --- Phase 2: finders sized to the diff ------------------------------------

const FINDER_DEFS = {
  combined: {
    label: 'review:all',
    // The only reviewer on the PR, and on the small path there is no deep scout
    // behind it either — so this one carries the whole diff and earns high effort.
    effort: 'high',
    prompt: `${PREAMBLE}

YOUR SCOPE: everything. You are the ONLY dimensional reviewer on this PR, so no dimension below belongs to anybody else. (Do not infer the PR's size from that — read the size line in the brief above. A caller can cap the fleet at one reviewer on a large change.)
Work through, in priority order: (1) correctness — does it do what it claims, what breaks at the edges; (2) security — auth, authorization, input handling, secrets, injection, anything that widens what an attacker or a lower-privileged user can reach; (3) data and migrations — any schema change must ship with its migration; (4) tests — did coverage of the changed behavior actually land, or were failing tests deleted; (5) stale references — anything this PR removed that is still referenced elsewhere in the repo (docs, infra, CI, tests, agent rules, fixtures); (6) readability, project conventions, the sibling comparison below, and the structure-and-duplication checks above — you are the only reviewer on this PR, so they are yours.`,
  },
  security: {
    label: 'review:security',
    effort: 'high',
    prompt: `${PREAMBLE}

YOUR DIMENSION: security. You own authentication, authorization, and anything that widens the blast radius of a compromise.
Work the questions that have a concrete attacker or privilege story:
- Does any control get REMOVED or WEAKENED here (a guard, a check, a second factor, a domain/tenant boundary, a cookie attribute, a validation rule)? For each one: what is the compensating control on the head, and if there is none, what does an attacker gain and what do they need first?
- Authorization: after this change, is every sensitive route still gated? Enumerate the routes from the shared brief and check each one, rather than assuming the pattern holds.
- Credentials, sessions and tokens: where they live, how they are minted, revoked and rotated; whether revocation actually revokes (check the refresh/renewal path, not just the access path — a revocation that a renewal silently undoes is not a revocation).
- Boundary handling: untrusted input reaching queries, commands, file paths, deserialization, or outbound requests; anything reflected into a response or a template.
- Multi-tenant and cross-user isolation: can one account's identifier reach another account's data.
- Secrets and logs: credentials or personal data in logs, error bodies, commits, or fixtures.
- Enumeration and timing: does a public endpoint reveal whether an account exists or has a given property.
Also check whether documented security properties still hold in code — a doc that claims a uniform error response while the code returns a distinguishing one is a real finding.`,
  },
  server: {
    label: 'review:server',
    effort: 'high',
    prompt: `${PREAMBLE}

YOUR DIMENSION: server-side correctness, data integrity, and test adequacy.
- MIGRATIONS FIRST: the shared brief states whether schema changes ship with migrations. If they do not, work out the concrete failure mode and say it precisely — including the deferred one, where the ORM's tracked state is now out of sync and the NEXT generated migration for unrelated work silently carries these changes. If migrations DO exist, review them: destructive steps, ordering against a backfill, rollback, zero-downtime.
- DATA LIFECYCLE: for any column, field, or credential this PR stops using — what happens to accounts and rows that only have the old value? Is there a backfill, a bridge, a forced-reset path? "Existing users are locked out on deploy" is a critical finding, and it is easy to miss because it never shows up in tests.
- Consistency: non-transactional multi-step writes, ordering between a database write and a cache/queue/external effect, what a partial failure leaves behind, and whether an idempotent early-return skips a step on retry.
- Error mapping and contracts: does the wire behavior match the declared contract (status codes, error codes, response shapes)? Do the request validators actually constrain what the handler assumes?
- Concurrency and time: races, granularity of any time-based comparison, inclusive-vs-exclusive boundaries.
- TESTS: did coverage for the NEW behavior land? Check whether deleted specs took real coverage with them, and whether any surviving assertion is now vacuous (asserting something that can no longer happen). The single mechanism a feature keys on being untested is a finding worth reporting.`,
  },
  client: {
    label: 'review:client',
    effort: 'high',
    prompt: `${PREAMBLE}

YOUR DIMENSION: client-side correctness and end-to-end behavior.
- State machine: for each flow this PR changes, walk the states — loading, empty, error, unauthorized, expired, mid-change — and find the ones with no handling or an unreachable branch left over from a removed step.
- CONSISTENCY ACROSS CALL PATHS: when the PR adds handling for some condition in one client path, check EVERY other path that can hit the same condition — a second HTTP client, streaming or long-poll code, websockets, background refresh, file downloads with a non-JSON body. A rule enforced in one interceptor and bypassed by three other call sites is a real defect, and this is the highest-yield check on the client side.
- Server-side truth vs client-side gate: anything the UI hides must also be enforced by the server. A hidden button in front of a reachable route or endpoint is an access-control finding, not a UI nit — verify by checking the route guards and the endpoint, not the menu.
- Deleted screens and routes: dangling imports, dead links, routes that now resolve to nothing, external entry points (emails, bookmarks, reverse-proxy or CDN path rules, infrastructure config) still pointing at them.
- Navigation added by this PR: where does it land for each role or account state, including the states the author probably did not try.
- Contract drift at the boundary: do handwritten call sites reference generated client functions or models that actually exist on the head?
- Effects and lifecycle: subscriptions and listeners that outlive their owner, missing cleanup, redirect loops, stale cached data surviving a state reset.
- YOU OWN THE STRUCTURE HALF of the structure-and-duplication section above, because the shapes it describes live in client code: logic embedded in markup where no test can call it, a block that re-runs per row per render, and a near-identical copy of it in a sibling page or component. Do not summarise such a shape and move on — grade it, low or info, with the future divergent edit as the failure scenario. Nobody else on this review is looking for it.`,
  },
  hygiene: {
    label: 'review:hygiene',
    model: 'sonnet',
    effort: 'low',
    prompt: `${PREAMBLE}

YOUR DIMENSION: mechanical hygiene. This is search-and-confirm work, not deep reasoning — stay fast and cheap.

The scout already searched the repo for every symbol this PR removes. Here are the surviving references:

=== STALE REFERENCE HITS (from the scout — confirm, group, and report; do NOT re-run the whole search) ===
${brief.staleReferenceHits}
=== END ===

Your job:
1. Turn those hits into findings, GROUPED BY THEME rather than one per line (for example: user-facing copy still describing a removed feature; documentation that is declared authoritative in this repo and now contradicts the code; infrastructure or CI still referencing removed routes, env vars or flags; test fixtures and knowledge bases still teaching removed behavior). Spot-check a handful of the scout's hits against the head ref to confirm they are real and not, for example, an intentional history section in a changelog.
2. Dead code and dependencies: exported symbols with no remaining callers, unused imports, dependencies in any package manifest whose last consumer this PR deleted, feature flags or enum members nothing reads any more, values written but never read.
3. Comments and docs INSIDE the changed code that now describe the old behavior. Newly-written comments that misdescribe the new behavior are worse than stale ones and should be graded higher.
4. Project conventions as they are written down: check this repo's CLAUDE.md and the files under .claude/rules for the binding ones, then verify the diff against them — file and symbol naming, required decorators or annotations on public endpoints, the comment policy, branch and commit message format, and whether files that must be updated alongside a given kind of change actually were. How a new class is built compared with its existing siblings is not yours: the reviewer who owns that side of the stack compares it, so do not grade it here.
5. Scope hygiene: files in this PR that do not belong to its stated purpose — unrelated edits, editor or tool config, logs, generated artifacts, anything a formatter dragged in. Before calling a file junk, check whether it is an established convention in this repo (git log on the path answers this quickly).
6. YOU OWN THE DUPLICATION HALF of the structure-and-duplication section above: the same user-visible string, label or key spelled out in more than one file in this diff. Grep the diff's added lines for repeated string literals — this is exactly the mechanical search-and-confirm work you are here for. Report them grouped as one finding, not one per occurrence, and apply that section's rule on localisation: strings matching what the edited area already does are not a defect.
Grade honestly: most of this is low or info. Reserve medium for something that will actively mislead a user, break a pipeline, or send someone to a dead page.`,
  },
}

// The fleet was decided in the Scout phase, from churn and file count. Nothing
// re-derives it here — sizing twice from two different inputs is how a ten-file
// PR ended up with four reviewers.
let finderKeys = plan.finders

// Budget guardrail: a stated token target trims the fleet before it trims rigor.
if (budget.total && budget.remaining() < 250_000 && finderKeys.length > 2) {
  const dropped = finderKeys.slice(2)
  finderKeys = finderKeys.slice(0, 2)
  log('Budget under 250k — running only ' + finderKeys.join(' + ') + ', dropped: ' + dropped.join(', '))
}

// Each side's new units are compared with their siblings by exactly one reviewer: that side's own
// when it runs, else the combined one, else the other side's, else security. A capped, trimmed or
// area-filtered fleet would otherwise leave a side with nobody comparing it. Hygiene never owns it.
const SIDE_SCOPE = {
  server: 'the server-side files — backend, the AI service, shared libraries',
  client: 'the client-side files',
}
const siblingOwner = (side) =>
  [side, 'combined', side === 'server' ? 'client' : 'server', 'security'].find((k) => finderKeys.includes(k))
function siblingDuty(key) {
  const sides = Object.keys(SIDE_SCOPE).filter((side) => siblingOwner(side) === key)
  if (sides.length === 0) return ''
  return '\n\n' + siblingCheck(sides.length === 2 ? 'every new unit in this PR' : SIDE_SCOPE[sides[0]])
}

phase('Review')
log('Running ' + finderKeys.length + ' finder(s): ' + finderKeys.join(', '))

const finderResults = await parallel(
  finderKeys.map((key) => () => {
    const def = FINDER_DEFS[key]
    const opts = { label: def.label, phase: 'Review', schema: FINDINGS_SCHEMA }
    if (def.model) opts.model = def.model
    if (def.effort) opts.effort = def.effort
    return agent(def.prompt + siblingDuty(key), opts)
  }),
)

const raw = []
finderResults.forEach((r, i) => {
  if (!r || !r.findings) {
    log('Finder ' + finderKeys[i] + ' returned nothing')
    return
  }
  for (const f of r.findings) raw.push({ ...f, source: finderKeys[i] })
})
log('Collected ' + raw.length + ' raw findings')

// Dedup across finders. This barrier is justified: verifying the same defect
// three times is exactly the waste this workflow exists to remove.
const byKey = new Map()
for (const f of raw) {
  const norm = String(f.title || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .slice(0, 55)
  const key = f.file + '::' + norm
  const prev = byKey.get(key)
  if (!prev) byKey.set(key, { ...f, sources: [f.source] })
  else prev.sources.push(f.source)
}
const rank = { critical: 0, high: 1, medium: 2, low: 3, info: 4 }
const deduped = [...byKey.values()].sort((a, b) => (rank[a.severity] ?? 5) - (rank[b.severity] ?? 5))
if (deduped.length !== raw.length) log(String(raw.length - deduped.length) + ' duplicate finding(s) merged')

// --- Phase 3: verify the expensive-to-be-wrong findings only ---------------

const needVerify = deduped.filter((f) => (rank[f.severity] ?? 5) <= 1)
const minor = deduped.filter((f) => (rank[f.severity] ?? 5) > 1)

let verified = needVerify
let refuted = []

// On a tiny PR the single reviewer has already read the whole diff end to end, so
// a second agent re-reading the same few hundred lines to refute it adds cost
// without adding an independent angle.
const skipVerify = (budget.total && budget.remaining() < 120_000) || !plan.verify

if (needVerify.length === 0) {
  log('No critical/high findings — skipping the verify phase')
} else if (skipVerify) {
  // Name the cause that actually fired. This used to hardcode the budget reason,
  // which was true while budget was the only cause and became a false log line the
  // moment tiny PRs started skipping verification too.
  log(
    (plan.verify ? 'Budget under 120k' : 'Tiny PR (' + CHURN + ' changed lines) — verification not warranted') +
      ' — SKIPPED verification of ' +
      needVerify.length +
      ' critical/high finding(s). They are reported UNVERIFIED.',
  )
  verified = needVerify.map((f) => ({ ...f, verdict: 'UNVERIFIED' }))
} else {
  phase('Verify')
  const BATCH = 4
  const MAX_VERIFIERS = 2
  const batchCount = Math.min(MAX_VERIFIERS, Math.ceil(needVerify.length / BATCH))
  const batches = Array.from({ length: batchCount }, () => [])
  needVerify.forEach((f, i) => batches[i % batchCount].push(f))
  log('Verifying ' + needVerify.length + ' critical/high finding(s) across ' + batchCount + ' verifier(s); ' + minor.length + ' medium-and-below reported as-is')

  const verdictSets = await parallel(
    batches.map((batch, bi) => () =>
      agent(
        `${PREAMBLE}

You are an ADVERSARIAL VERIFIER. Below are ${batch.length} critical/high findings from the review pass. Your job is to REFUTE them, not to agree with them. For each one:
- Reproduce the cited evidence yourself against the head ref. If you cannot reproduce it, that is a refutation.
- Hunt for counter-evidence: a compensating control elsewhere, a guard further up the call chain, a migration or backfill in another directory, a test that already covers it, an established convention in this repo that makes the "problem" intentional (git log on the path often settles this).
- Check the failure scenario actually follows. A finding whose premise holds but whose consequence does not is REFUTED.
Verdicts: CONFIRMED (you reproduced it and the failure follows) · PLAUSIBLE (could not confirm, could not refute) · REFUTED (say exactly what kills it) · DUPLICATE (same root cause as another finding in this batch — name it).
Re-grade severity honestly in BOTH directions; a confirmed finding whose impact is smaller than claimed should come down.
Copy each title EXACTLY as given so results can be joined.

FINDINGS TO ATTACK:
${JSON.stringify(
  batch.map((f) => ({
    title: f.title,
    file: f.file,
    line: f.line,
    severity: f.severity,
    category: f.category,
    description: f.description,
    failureScenario: f.failureScenario,
    evidence: f.evidence,
  })),
  null,
  2,
)}`,
        { label: 'verify:' + (bi + 1), phase: 'Verify', schema: VERDICTS_SCHEMA, effort: 'high' },
      ),
    ),
  )

  const verdicts = new Map()
  for (const set of verdictSets.filter(Boolean)) for (const v of set.verdicts) verdicts.set(v.title, v)

  verified = []
  for (const f of needVerify) {
    const v = verdicts.get(f.title)
    if (!v) {
      verified.push({ ...f, verdict: 'PLAUSIBLE', verifierNotes: 'no verdict returned' })
    } else if (v.verdict === 'REFUTED' || v.verdict === 'DUPLICATE') {
      refuted.push({ title: f.title, file: f.file, verdict: v.verdict, why: v.notes })
    } else {
      verified.push({ ...f, severity: v.severity, verdict: v.verdict, verifierNotes: v.notes })
    }
  }
  verified.sort((a, b) => (rank[a.severity] ?? 5) - (rank[b.severity] ?? 5))
}

log(
  'Done: ' +
    verified.length +
    ' verified critical/high · ' +
    minor.length +
    ' medium-and-below · ' +
    refuted.length +
    ' refuted' +
    (budget.total ? ' · spent ' + Math.round(budget.spent() / 1000) + 'k' : ''),
)

return {
  pr: brief.prRef,
  title: brief.title,
  // Pin the review to this commit when posting: pass it as commit_id on the GitHub review, and
  // hand it to pr-recheck as reviewedSha so the re-check diffs against exactly what was reviewed.
  headSha: brief.headSha,
  baseSha: brief.baseSha,
  sizeClass: brief.sizeClass,
  descriptionAccurate: brief.descriptionAccurate,
  whatItActuallyDoes: brief.actualSummary,
  findersRun: finderKeys,
  blockers: verified,
  minor,
  refuted,
  skippedPaths: brief.skipped || SKIP,
}
