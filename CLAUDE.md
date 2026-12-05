# Fintech Research Assistant — hybrid knowledge graph + RAG

The base setup of this repository (this file, `PLAN.md`, `docs/TASK.md`, `.gitignore` and the `.claude/`
folder with rules, skills, hooks and settings) was made on 03.12.2026 by a Claude Code session outside
this repository. The rules, skills, hooks and settings were copied from another of the developer's
projects; see "Copied configuration" below.

## What this is

An assignment. The full brief is `docs/TASK.md` (kept local and git-ignored; a summary is in `docs/BRIEF.md`) — read it first. In short:
ingest a few SEC filings (10-K), extract entities and relations into a knowledge graph, build a vector
index of the text, and answer analysts' natural-language questions with a hybrid engine that combines both
and cites the sources. Deliverables: a Python backend (pipeline + REST API), a minimal working frontend,
a `README.md` (design decisions, trade-offs, how to run, which AI tools were used and for what), and the
full exported conversation log of the primary AI assistant committed to the repository.

- **Deadline:** Saturday 05.12.2026 (five days from 30.11.2026, when the brief arrived).
- **Time budget:** about 8 hours of work.
- **Submission:** a reply to the email that sent the brief, with one GitHub repository or gist link. The brief asks
  for a public one, and it will be public (developer's decision, 04.12.2026) — under a separate GitHub
  account, not the developer's primary one. The developer sends that account's name and email; set them as
  the repo-local git identity before the first commit. Publishing and the reply email are the developer's
  decisions — never commit, push to a remote, create a GitHub repository or send anything without the
  developer's explicit yes.
- **Privacy:** the session log is published with the assignment. Nothing from the developer's other
  projects on this machine may enter a session: filter machine-wide listings to this repository before
  printing them, and never open paths outside it.
- **What follows:** an interview with a deep dive into the code and the trade-offs. Every design choice
  must be one the developer can explain; prefer simple, explicit code over clever code.

The working plan, steps and open decisions are in `PLAN.md`.

## Working with the developer

- **Everything in this repository is in English** (developer's decision, 03.12.2026): code, comments,
  commit messages, `README.md`, `PLAN.md`, `CLAUDE.md`, rules, skills, data notes — plain and short. Only
  the chat with the developer follows the language of their message (rule `response-style`).
- The developer writes the code with the assistant; propose, explain and implement step by step, and keep
  `PLAN.md` current (what is done, what is next).
- Never commit secrets: keys come from environment variables (`.env`, git-ignored; `.env.example` is
  committed with empty values). Never open or print `.env`.

## Tasks and bugs

The project keeps its own tracker under `management/` (adapted 03.12.2026 from the developer's larger
project): one markdown file per task or bug, created with `python management/new.py`, decisions in
`management/decisions/`, the automatic session log in `management/logs/`. The session logs go into the repository as they are, including the developer's messages in Russian (developer's decision, 03.12.2026) — the one exception to "everything in English". Rule: `project-tracking`;
mechanics: skill `dev-management`; overview: `management/README.md`. Each step of `PLAN.md` becomes a
task before it starts, and is closed when its Done criteria are checked.

## Stack (default, see `PLAN.md` for the reasoning)

Python 3.14 (3.12–3.14; not 3.15 until ONNX Runtime ships wheels for it), uv, FastAPI + Pydantic,
ChromaDB (file-based) with its built-in ONNX embedding model for vectors, NetworkX (persisted to JSON)
for the graph, an Astro page (`frontend/`, built to static files that FastAPI serves), pytest and Ruff.

**The LLM is provider-agnostic (developer's decision, 03.12.2026).** One small interface in the code over
LangChain's universal model initialization with structured output, chosen by `LLM_PROVIDER` in `.env`.
**Only OpenAI is installed and tested for now (developer's decision, 04.12.2026)**: another provider is a
change of `LLM_PROVIDER` and the model ids plus installing its `langchain-*` package; an OpenAI-compatible
local server (LM Studio) connects through `LLM_BASE_URL`. Embeddings are ChromaDB's built-in model only.
The document set is NVIDIA, AMD,
Intel (10-K) and TSMC (20-F) — developer's decision, 03.12.2026; the reasoning is in `PLAN.md`. Every variable is listed in `.env.example`; the real `.env`
(git-ignored) holds the keys. **Tests and
development runs use OpenAI.** Model ids change often — before writing a default model id for a provider,
check that provider's current documentation (rule `web-search-when-in-doubt`), never take it from memory.

## Branch and runtime

One branch, `main`; no remote until the developer publishes. Nothing is deployed: the service runs
locally (`uv run uvicorn app.api:create_app --factory`), so there is no deployed runtime to keep current.

## Gates

Run from the repository root; all must pass before a commit:

- `uv run ruff check .` and `uv run ruff format --check .` — lint and format (`.claude/` and `management/`
  are excluded: copied tooling is never reformatted).
- `uv run pytest` — unit and API tests with a fake model, no network.
- `uv run pytest -m live` — one call to the real provider; needs the key in `.env`.
- `npm run build` in `frontend/` — type-checks and builds the page.
- `uv run python -m eval.run` — the evaluation questions against the processed documents (real model).

## Copied configuration

- `.claude/rules/` — general working rules (before starting work, access checks, response style, session
  budget, web search when in doubt, working autonomously, architectural forks, code quality, finishing work,
  merge conflicts, Serena). Where a rule names a folder, command or tracker of the source project
  (`management/`, `make …`), it does not exist here — apply the rule's intent only.
- `.claude/skills/` — `dev-ai-llm-engineering` (LangChain/LangGraph and RAG reference),
  `dev-ai-prompt-generation`, `dev-ai-tests`, `dev-pr-review`. They were written for the source project:
  placeholders in them (`<llm-service>`, `<frontend>`, its test tiers and datasets) stand for that
  project's own parts and do not exist here. Use their general guidance; ignore the project-specific parts.
  The three `dev-ai-*` skills are kept local (git-ignored).
- `.claude/agents/change-reviewer.md`, `.claude/workflows/`, `.claude/hooks/` (usage limits, work audit,
  sound — thin launchers), `.claude/bin/` (their Windows binaries; on macOS or Linux the hooks silently do
  nothing), `.claude/settings.json`, `.claude/usage-limits-config.json`, `.mcp.json` (Serena, Context7).
  The work-audit hook writes session events to `management/logs/`.
- **Git ignores only secrets and build garbage** (developer's decision, 03.12.2026): `.env`, Python
  environments and caches, generated data. Everything else, this file, `PLAN.md` and the whole `.claude/`
  folder included, goes into the repository. Copied skills were scrubbed of the source project's
  internal names (03.12.2026) — keep it that way.

## The AI conversation log (required deliverable)

The brief requires the full exported conversation log of the primary AI assistant. Claude Code keeps each
session as a JSONL transcript under `%USERPROFILE%\.claude\projects\<this-folder-as-slug>\`.
`python scripts/export_ai_log.py` exports this project's sessions to Markdown in `ai-log/` (committed),
replacing e-mail addresses, the user folder and every term in the git-ignored `scripts/redact.local.txt`.
Re-run it as the last step before every commit that is meant to be published, and check the result for
secrets and personal data. Only this project's sessions are exported (developer's decision, 04.12.2026):
the setup session ran elsewhere and is not included; the README says so.
