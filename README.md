# Fintech Research Assistant

A prototype for investment analysts: it reads SEC annual reports, builds a **knowledge graph** of the
companies, people, products and events they name and a **vector index** of their text, and answers
questions in natural language from both, citing the sentence behind every claim.

A summary of the brief is in [docs/BRIEF.md](docs/BRIEF.md); the full text came with the assignment.

## What it does

1. **Process documents.** Four annual reports are cut into sections and passages. Every passage is
   embedded into a vector index. A language model reads the passages and extracts entities and typed
   relations; each relation must quote the sentence that states it, and code drops any relation whose
   quote is not in the text. The relations become a graph.
2. **Ask.** The question is matched against the graph's entities. The facts around them (and the facts
   that connect two of them through a shared neighbour) are ordered — first by the kind of fact the
   question asks for, then by meaning — and put next to the passages nearest to the question. The model answers from these numbered sources only and cites them
   as `[n]`; code checks every citation.
3. **See the result.** The page shows the answer, which path was used (graph + text, or text only), the
   sources the answer cites and the ones it did not, and a small browser of the graph.

The documents are NVIDIA, AMD and Intel (10-K) and TSMC (20-F, the annual report of a foreign issuer).
A 10-K describes one company, so three unrelated companies give three disconnected graphs and nothing
for a hybrid engine to show. These four name each other as competitors, customers and suppliers.

On these four reports a run gives 1,290 passages, about 820 entities and 820 relations (63 more were
dropped by the evidence check). The first run takes about six minutes; a repeat under a minute,
because the extraction calls are cached. All nine evaluation questions pass (see "Evaluation").

## Run it

Needs [uv](https://docs.astral.sh/uv/) (it installs Python 3.14 itself), Node.js 22 or newer, and an
OpenAI API key.

```bash
uv sync                                   # backend dependencies
cp .env.example .env                      # then put your key into OPENAI_API_KEY
cd frontend && npm install && npm run build && cd ..
uv run uvicorn app.api:create_app --factory --port 8000
```

Open <http://localhost:8000>, press **Process documents** and wait for "Ready" (a few minutes the first
time: about 80 MB of embedding model is downloaded once, and the extraction calls are cached on disk, so
a second run is quick). Then ask. API documentation is at <http://localhost:8000/docs>.

The four reports are committed in `data/raw/`, so nothing is downloaded from the SEC. To fetch them
again, delete the files and set `SEC_USER_AGENT`: the SEC serves automated clients only when they
declare a contact.

| Variable            | Default        | Meaning                                                               |
| ------------------- | -------------- | --------------------------------------------------------------------- |
| `OPENAI_API_KEY`    | —              | The key of the provider in use; read by its LangChain integration     |
| `LLM_PROVIDER`      | `openai`       | Any provider LangChain's `init_chat_model` knows                      |
| `LLM_EXTRACT_MODEL` | `gpt-6-luna`   | Cheap model: one call per four passages during processing             |
| `LLM_ANSWER_MODEL`  | `gpt-6.2-sol`  | Stronger model: one call per question                                 |
| `LLM_BASE_URL`      | —              | An OpenAI-compatible server (LM Studio, vLLM) instead of the provider |
| `SEC_USER_AGENT`    | —              | `"Your Name you@example.com"`; only needed to re-download the reports |
| `DATA_DIR`          | `data`         | Where reports, indexes, the graph and the cache live                  |

Checks:

```bash
uv run pytest                 # unit and API tests with a fake model: no key, no network
uv run pytest -m live         # one call to the real provider
uv run ruff check . && uv run ruff format --check .
uv run python -m eval.run     # the evaluation questions, asked of the running server
```

## Evaluation

`eval/questions.json` holds nine questions with what a correct response must contain: the path used
(graph + text or text only), the entities recognised, graph facts that must be retrieved, reports that
must be cited, words the answer must contain, and one question the documents cannot answer, which must
be refused. `eval/run.py` asks them through the API of the running server and reports each failure.
Result on the four reports: 9 of 9, on each of the last three runs (one after a server restart). Answers come
from a language model, so a pass is a statement about those runs, not a guarantee.

The questions earned their keep: the first real run passed 7 of 9. "Who manufactures AMD's chips?" did
not retrieve "TSMC supplies AMD", because AMD has about 200 facts and ranking them by similarity to the
question alone put that fact 93rd, behind the competitor facts. That is why facts are now ordered by
kind first (see "The graph selects" below).

## Architecture

```text
SEC EDGAR ─► download ─► cut sections by "Item N" headings ─► passages (~1000 characters)
                                                                 │                │
                                                                 ▼                ▼
                                             LLM extraction (4 passages     embeddings
                                             per call, cached on disk)     (ChromaDB's built-in model)
                                                                 │                │
                                               evidence check: the quote          │
                                               must be in the passage             │
                                                                 ▼                ▼
                                       entity resolution ─► graph (NetworkX)   passages index
                                                                 │
                                                                 └─► facts index (each edge as a sentence)

question ─► entities named in it ─► facts around them (1 hop) and between them (2 hops),
                                    ordered by kind asked for, then by meaning   ─┐
         └► passages nearest to the question                                     ─┤
                                                                                  ▼
                       numbered sources ─► answer model ─► citation check ─► answer + sources
```

| Part                 | File                | What it holds                                                      |
| -------------------- | ------------------- | ------------------------------------------------------------------ |
| Settings             | `app/config.py`     | Everything configurable, from the environment                      |
| Documents            | `app/filings.py`    | The four reports and the names each issuer goes by                 |
| Download             | `app/edgar.py`      | Fetch once from EDGAR; later runs use the file                     |
| Sections             | `app/sections.py`   | HTML to text lines, sections cut by their headings                 |
| Passages             | `app/chunking.py`   | LangChain's recursive splitter, ids that never change              |
| Vector indexes       | `app/vectors.py`    | ChromaDB on disk: one index of passages, one of facts              |
| Model access         | `app/llm.py`        | The only file that knows a model exists: `extract` and `answer`    |
| Extraction           | `app/extraction.py` | The prompt, the disk cache, the evidence check                     |
| Graph                | `app/graph.py`      | Entity resolution, the graph, linking a question to entities       |
| Hybrid query         | `app/query.py`      | Graph facts + passages, the answer prompt, the citation check      |
| Pipeline             | `app/pipeline.py`   | The background run and its status                                  |
| API                  | `app/api.py`        | REST endpoints; serves the built page                              |
| Page                 | `frontend/`         | One Astro page and one TypeScript file                             |
| Evaluation           | `eval/`             | Questions with expected results, and the script that checks them   |

### API

| Method and path                 | Purpose                                                              |
| ------------------------------- | -------------------------------------------------------------------- |
| `POST /api/ingest`              | Start processing in the background (202; 409 if already running)     |
| `GET /api/ingest/status`        | State, stage, progress, counts, warnings, error                      |
| `POST /api/query`               | `{"question": "..."}` → answer, mode, entities, fact kinds, sources  |
| `GET /api/documents`            | The reports and their SEC links                                      |
| `GET /api/graph/entities`       | Entities, most mentioned first; `?type=Company&limit=50`             |
| `GET /api/graph/entities/{id}`  | One entity and every fact about it, with evidence                    |
| `GET /api/health`               | Liveness                                                             |

## Design decisions and trade-offs

**Extraction by a language model, with a quote for every relation.** spaCy or GLiNER find names cheaply
but not who supplies whom. A model does, but it can invent. So the schema makes it quote the sentence
first and name the relation second, and code looks the quote up in the passage: an invented relation
has no sentence to quote and removes itself. The same lookup tells which passage the fact came from,
which is what makes it citable. The cost is one cheap-model call per four passages; results are cached
on disk by a hash of the model, the prompts and the schema, so a re-run is free and an edited prompt
is never served stale answers. A name counts as present only as whole words ("Arm" is not in "harm").

**"We" is resolved before extraction, not after.** A report calls its issuer "we" or "the Company". The
prompt says whose report it is, so the model writes the name. Telling the model what the system
already knows is more reliable than repairing pronouns afterwards.

**Entity resolution is deliberately simple.** A name becomes a key: lower case, no punctuation, no legal
suffix. The four issuers have an alias table ("Advanced Micro Devices" is AMD) and carry their SEC id.
Reports introduce their own short names — "GlobalFoundries Inc. (GF)" — and these are learned before
the graph is built, so a later "GF" is the same company; a short name given to two companies is left
alone. A person named only by surname joins the one longer-named person that ends with it. This merges
what matters most for these documents; it does not merge "Samsung" with "Samsung Electronics", or a
product with its longer name. Fuzzy matching or a model-based merge would catch more and would also merge
things that are different; with every fact showing its quote, an unmerged duplicate is visible and harmless,
a wrong merge is neither.

**Both stores are always asked.** There is no router deciding "graph or vectors": a wrong routing
decision loses a whole source. The graph contributes when the question names an entity it knows;
otherwise the answer comes from passages alone and the response says so (`mode: vector_only`).

**The graph selects; the kind of fact and the vectors order.** A company like AMD has about 200 facts
and only a dozen fit in a prompt. Two orderings are applied. First by kind: one call to the small model
reads the question and names the relation types it is about ("who makes AMD's chips?" → supplies), and
facts of those types go first. Then by meaning: each fact is also stored — its statement plus the
quoted sentence — in a second small vector index, and the candidates are ranked there against the
question. Within a kind, facts that tie two entities of the question together go first, including
two-hop links through a shared neighbour (NVIDIA and AMD share a supplier) — the non-obvious
connections the brief asks for. The extra call is one short request per question and is skipped when
the question names no known entity; if it names the wrong kinds, the right facts are only ranked
lower, never excluded, and the page shows which kinds were looked for.

**Linking the question to entities is string matching.** Whole-word match on every known name of every
connected entity. It is deterministic and explainable and costs nothing; it misses paraphrases ("the
Taiwanese foundry"), in which case the engine still answers from the text.

**Answers are checked, not trusted.** The model sees numbered sources and must cite them. Code verifies
that every `[n]` exists; a citation of a source that was never given is removed and reported, and an
answer with no citation at all is flagged. When the sources do not answer the question the model must
say "The documents do not say." — checked in the evaluation with a question about a company that is
not in the set.

**Passages are sized for the embedding model.** ChromaDB's built-in model (all-MiniLM-L6-v2 on ONNX
Runtime) reads at most 256 tokens, about 1000 characters; a longer passage would be embedded only by
its beginning. Each passage is embedded together with its origin ("NVIDIA 10-K FY2026, Risk Factors"),
because a report says "we" where a question says "NVIDIA". This model needs no key and no gigabytes of
PyTorch; a provider's embedding model would retrieve better and is the first upgrade.

**One small interface over LangChain's model initialization.** The code knows two operations —
`extract(schema)` and `answer` — and no provider. Only OpenAI is installed and tested; another provider
is a change of `LLM_PROVIDER` and the model ids plus installing its `langchain-*` package, and I have
not run that path.

**Own section cutter instead of an SEC parsing library.** Every report of a form announces its parts
with the same "Item N" headings; each item also appears in the table of contents, so the longest span
wins. One short function that can be explained line by line; `edgartools` would do more and explain
less. Intel's report does not follow the Item order — it has its own chapter titles and a
cross-reference table at the end — so its entry in the document list names the headings to cut by.
A section that cannot be found is an error, never an empty result.

**NetworkX and a JSON file; ChromaDB on disk; no queue.** Right for four documents and one user. At
scale: a graph database, a task queue for processing, incremental re-processing of changed documents
only.

**Processing runs in the background.** It takes minutes, so `POST /api/ingest` returns at once and the
page polls the status. One failed extraction call does not lose the run: it is counted and shown.

**Astro for the page.** One static page with typed browser code; it is built to plain files that the
backend serves, so there is one process to run. It does add Node.js to the setup.

## Limits

- Tables are flattened to text rows; numeric questions ("what was revenue?") are answered only as well
  as text search finds the row. The SEC's XBRL "company facts" API gives clean numbers and would be the
  next source to add as graph facts.
- Board members and their other boards are mostly in proxy statements, which are not ingested.
- Entity resolution merges issuers, short names the reports introduce, and surnames (see above);
  other variants of a name ("NXP" and "NXP Semiconductors") stay separate nodes.
- The evidence check drops a relation whose quote the model reworded: 63 of about 890 on these reports.
- Asking a question while "Process again" is rebuilding the indexes can fail or see a partial index;
  the indexes are replaced in place, not swapped.
- Relations are what a report states, not verified facts: "AMD competes with NVIDIA" is AMD's statement.
- The evaluation checks retrieval, citations and key words, not the quality of the prose.
- No authentication, one user, one process; the status of a run is kept in memory.
- Only the server may open the data folder. During development a second process that opened the vector
  store while the server was running left it unreadable for the facts index until the next processing
  run; I could not reproduce the exact trigger in isolation, so the rule is simply one process — the
  evaluation therefore goes through the API. Files written by an older version of the code are
  detected at start and reported as "process the documents again".

## AI tools

The project was built with **Claude Code** (Anthropic's coding agent) as the primary assistant, working
in the repository under my direction: I set the scope and made the decisions (document set, provider
strategy, build order, what is published), it researched current library and model versions, proposed
the design, wrote the code and tests, and ran them. The `.claude/` folder holds the working rules and
skills it followed; `management/` holds the task tracker and the automatic record of each session.

The exported conversation is in [`ai-log/`](ai-log/): my messages, the assistant's replies and reasoning,
and every tool call with its result (long results are cut). It is produced by
`scripts/export_ai_log.py`, which replaces personal data — e-mail addresses, the local user folder and
the names of my unrelated projects on the same machine — with placeholders. The repository's initial
setup (the copied rules and the first plan) was done in a session outside this project and is not part
of the log.

At run time the service uses OpenAI models through LangChain: a small one for extraction and a larger
one for answers.
