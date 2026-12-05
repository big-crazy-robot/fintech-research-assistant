# The assignment in short

A take-home assignment. The full brief belongs to the company that set it and is not published here;
this is a summary in our own words.

- **Problem:** analysts at a fictional research firm read SEC annual reports by hand to find links between
  companies, executives and financial events. The prototype should let them ask questions in plain
  language and get answers backed by the source documents.
- **What to build:** a Python backend that ingests a few sample filings, extracts key entities into a
  knowledge graph, builds a vector index of the text, and answers questions with a hybrid of the two
  behind a REST API; plus a minimal working frontend for the end-to-end flow (process the documents, ask,
  see the answer). System design and backend quality matter most; the UI need not be polished.
- **Deliverables:** one public GitHub repository; a README with the design decisions, trade-offs, how to
  run it, and which AI tools were used and for what; the exported conversation log of the AI assistant.
- **Rules:** no secrets in the repository; be ready to walk through any part of the code in a follow-up
  interview.
