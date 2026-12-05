# Plan

Brief: `docs/TASK.md` (local; summary in `docs/BRIEF.md`). Deadline: Saturday 05.12.2026. A code deep-dive interview follows, so every
decision must be simple and easy to explain. The design, its trade-offs and the run steps are in
`README.md`; this file holds the decisions taken, the state of the work and what is next.

## Decisions (the developer's)

03.12.2026

- Documents: NVIDIA, AMD, Intel (10-K) and TSMC (20-F) — a set whose reports name each other.
- The LLM sits behind one provider-agnostic interface; development and tests use OpenAI.
- Everything in the repository is in English; git ignores only secrets and build output.

04.12.2026

- The repository will be public, under a separate GitHub account. Its name and email become the
  repo-local git identity before the first commit. Nothing is committed or published before that.
- Only OpenAI for now: LangChain's universal model initialization with `langchain-openai` as the only
  integration installed.
- Build order: a thin end-to-end slice first, then the graph.
- The raw filings are committed (`data/raw/`), so reviewers need no download.
- The SEC contact: the downloader reads it from `SEC_USER_AGENT`. A generic project name was the first
  choice, but the SEC's document server refuses clients without a real contact, so the new account's
  name and email will be used for the one download.
- AI log: this project's sessions only, exported with personal data replaced.
- IDE folders and the assistant's helper executables are git-ignored.
- Stack as proposed (see `README.md`); passages split with LangChain's text splitters; the page in Astro.

05.12.2026

- Git identity of the new account set for this repository; the SEC contact is the same address.
- The developer's real name is kept out of published material: the session-log folder was renamed and
  the name is in the private redaction list of the AI-log export.
- `.env.example` rewritten to the variables the README lists.
- Publication answers: the commits carry the address given for the new account (the private
  "noreply" address was offered and declined); the automatic session record under `management/logs/`
  is committed as it is, unedited; the assistant commits, creates the public repository under
  `big-crazy-robot` and pushes.

## State on 05.12.2026

Built and verified on the four real reports (1,290 passages, about 820 entities, 820 relations):

- settings, download, section cutting (Intel by its own headings), passages, two vector indexes;
- LLM extraction with the evidence check and the disk cache; entity resolution including the short
  names the reports introduce; the graph;
- the hybrid query engine: facts ordered by the kind the question asks for, then by meaning; the
  citation check;
- the REST API with background processing; the Astro page;
- 32 tests with a fake model, one live test, the evaluation through the API: 9 of 9;
- an independent code review (18 findings): 16 fixed, 2 recorded as limits in the README;
- README, the AI-log export script with redaction.

Found on the real data and fixed at the cause: relations wrongly dropped by the evidence check (quotes
across a passage boundary, invented event names, stray spaces before punctuation); duplicate company
nodes; supplier facts ranked below competitor facts.

## Next

1. **Reply email** with the repository link (the developer sends it).

Bonus if time is left: XBRL key metrics as graph facts; proxy statements for directors; a Dockerfile.

## Likely interview questions

- Why LLM extraction rather than spaCy; what it costs and how it is cached; how invented relations are
  caught (the evidence check).
- How the same entity under different names gets merged, and what is deliberately not merged.
- How the hybrid search combines graph and vectors; why there is no router; what happens when no entity
  is found.
- Why graph facts are ordered by kind first and through a second vector index second; what the extra
  model call costs and what happens when it is wrong.
- How hallucinations are kept down: context-only answers, numbered sources, the citation check.
- Why these four companies; what a 10-K does and does not contain.
- How it would scale: a graph database, a task queue, incremental processing, a bigger evaluation set.
- Where the AI assistant helped and what was decided by hand.
