"""Check the running service against questions with known answers: `uv run python -m eval.run`.

For each question in eval/questions.json it checks what can be checked without a judge:
the mode (graph + text, or text only), the entities recognised, the graph facts retrieved, the
reports the answer cites, words the answer must contain, and whether it refuses when it should.
It asks the running server (start it and process the documents first), so the whole path is
exercised: API, retrieval, the real models. Another address: `python -m eval.run http://host:port`.
"""

import json
import sys
from pathlib import Path

import httpx

from app.models import QueryResponse
from app.query import NOT_IN_DOCUMENTS

DEFAULT_SERVER = "http://127.0.0.1:8000"

QUESTIONS = Path(__file__).parent / "questions.json"


def failures(expected: dict, response: QueryResponse) -> list[str]:
    """What the response got wrong, as short messages; empty when it passes."""
    problems: list[str] = []
    refused = NOT_IN_DOCUMENTS in response.answer
    if expected.get("refusal", False) != refused:
        problems.append("refused" if refused else "should have said the documents do not say")
    if "mode" in expected and response.mode != expected["mode"]:
        problems.append(f"mode {response.mode}, expected {expected['mode']}")
    linked = {entity.id for entity in response.entities}
    if missing := set(expected.get("entities", [])) - linked:
        problems.append(f"entities not recognised: {sorted(missing)}")
    retrieved_facts = [source.fact or "" for source in response.sources]
    for fact in expected.get("facts", []):
        if not any(fact in retrieved for retrieved in retrieved_facts):
            problems.append(f"fact not retrieved: {fact}")
    cited_docs = {source.doc_id for source in response.sources if source.cited}
    if missing := set(expected.get("cited_docs", [])) - cited_docs:
        problems.append(f"reports not cited: {sorted(missing)}")
    for text in expected.get("answer_contains", []):
        if text.lower() not in response.answer.lower():
            problems.append(f"answer lacks {text!r}")
    return problems + response.warnings


def main() -> int:
    server = sys.argv[1] if len(sys.argv) > 1 else DEFAULT_SERVER
    cases = json.loads(QUESTIONS.read_text(encoding="utf-8"))
    passed = 0
    with httpx.Client(base_url=server, timeout=180) as client:
        for case in cases:
            reply = client.post("/api/query", json={"question": case["question"]})
            if reply.status_code != 200:
                print(f"The server answered {reply.status_code}: {reply.text}")
                return 2
            response = QueryResponse.model_validate(reply.json())
            problems = failures(case, response)
            passed += not problems
            print(f"{'PASS' if not problems else 'FAIL'}  {case['question']}")
            for problem in problems:
                print(f"      - {problem}")
            print(f"      {response.answer.replace(chr(10), ' ')[:300]}")
    print(f"\n{passed}/{len(cases)} passed")
    return 0 if passed == len(cases) else 1


if __name__ == "__main__":
    sys.exit(main())
