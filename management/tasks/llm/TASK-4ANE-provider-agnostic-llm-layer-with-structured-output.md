---
id: TASK-4ANE
title: 'Provider-agnostic LLM layer with structured output'
priority: P1
status: RESOLVED
module: llm
area: ''
batch: ''
created: 2026-12-04
closed:
assignee: ''
req: 'TASK:hybrid-query'
source: ''
---

# TASK-4ANE — Provider-agnostic LLM layer with structured output

- **Goal:** The code reaches a model through one interface that names no provider.
- **Done criteria:**
  - `extract(schema)` returns a validated object from the real provider
  - `answer` returns text
  - a live test passes with OpenAI
- **Log:**
  - 2026-12-04 — created.
  - 2026-12-04 — LangChain init_chat_model behind `extract` / `answer`; live test passes on OpenAI (gpt-6-luna, gpt-6.2-sol).
  - 2026-12-05 — verified on the real run (0 failed extraction calls) and by the live test; the same interface now also reads a question for the kinds of fact it asks about.

## Screenshots

None yet. Add one with `python management/new.py attach <id> <image> --note="what it shows"`.
