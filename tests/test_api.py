"""End to end through the API, with the fake model: ingest -> status -> query -> graph."""

import pytest
from fastapi.testclient import TestClient

from app.api import create_app
from app.models import Source
from app.pipeline import Pipeline
from app.query import NOT_IN_DOCUMENTS, check_citations
from tests.conftest import AMD, NVDA, TSM, FakeLLM, filing_html


def source(n: int) -> Source:
    return Source(n=n, kind="text", label="NVIDIA 10-K FY2026, Business", doc_id="d", chunk_id="c", text="t")


def test_citation_check_marks_cited_sources_and_removes_unknown_ones():
    sources = [source(1), source(2), source(3)]
    answer, warnings = check_citations("AMD competes [1][7]. TSMC supplies [2, 9].", sources)
    assert answer == "AMD competes [1]. TSMC supplies [2]."
    assert [s.cited for s in sources] == [True, True, False]
    assert "[7], [9]" in warnings[0]


def test_citation_check_flags_an_uncited_answer_but_not_a_refusal():
    assert "cites no source" in check_citations("AMD is a competitor.", [source(1)])[1][0]
    assert check_citations(NOT_IN_DOCUMENTS, [source(1)]) == (NOT_IN_DOCUMENTS, [])


@pytest.fixture
def client_and_llm(settings):
    settings.raw_dir.mkdir(parents=True)
    (settings.raw_dir / "NVDA-10-K-2026.htm").write_bytes(filing_html())
    llm = FakeLLM()
    return TestClient(create_app(Pipeline(settings, llm, filings=[NVDA]))), llm, settings


def test_query_before_processing_is_refused(client_and_llm):
    client, _, _ = client_and_llm
    assert client.get("/api/health").json() == {"status": "ok"}
    assert client.get("/api/ingest/status").json()["state"] == "idle"
    assert client.post("/api/query", json={"question": "Who competes with NVIDIA?"}).status_code == 409


def test_ingest_then_hybrid_query(client_and_llm):
    client, llm, settings = client_and_llm
    assert client.post("/api/ingest").status_code == 202  # TestClient runs the background task before returning
    status = client.get("/api/ingest/status").json()
    assert status["state"] == "done", status
    # Four edges, not three: TSMC is not among this run's issuers, so its long and short names have
    # no alias entry and stay two nodes. Only issuers are merged across names (a documented limit).
    assert status["documents"] == 1 and status["chunks"] > 5 and status["relations"] == 4
    assert status["rejected_relations"] > 0  # the fake model invents one relation per call

    response = client.post("/api/query", json={"question": "Who competes with NVIDIA?"}).json()
    assert response["mode"] == "hybrid"
    assert [e["id"] for e in response["entities"]] == ["company:nvidia"]
    graph_sources = [s for s in response["sources"] if s["kind"] == "graph"]
    assert {s["fact"].split(" (")[0] for s in graph_sources} == {
        "NVIDIA competes with Advanced Micro Devices, Inc.",
        "TSMC supplies NVIDIA",
        "Taiwan Semiconductor Manufacturing Company Limited supplies NVIDIA",
        "Jensen Huang is an executive of NVIDIA",
    }
    assert [s["n"] for s in response["sources"]] == list(range(1, len(response["sources"]) + 1))
    assert response["sources"][0]["cited"] is True and response["warnings"] == []
    assert "[1] Graph fact:" in llm.prompts[0] and llm.prompts[0].endswith("Question: Who competes with NVIDIA?")

    # With room for one fact only, it is one of the kind the question was read as asking for.
    settings.max_graph_facts = 1
    top = client.post("/api/query", json={"question": "Who is the chief executive of NVIDIA?"}).json()
    assert top["relations"] == ["EXECUTIVE_OF"]
    assert [s["fact"] for s in top["sources"] if s["kind"] == "graph"] == [
        "Jensen Huang is an executive of NVIDIA (President and Chief Executive Officer)"
    ]

    vector_only = client.post("/api/query", json={"question": "Why did revenue grow?"}).json()
    assert vector_only["mode"] == "vector_only" and vector_only["entities"] == []
    assert all(s["kind"] == "text" for s in vector_only["sources"])

    entities = client.get("/api/graph/entities", params={"type": "Company"}).json()
    assert "NVIDIA" in {e["name"] for e in entities} and all(e["type"] == "Company" for e in entities)
    detail = client.get("/api/graph/entities/person:jensen huang").json()
    assert detail["facts"][0]["detail"] == "President and Chief Executive Officer"
    assert client.get("/api/graph/entities/company:nobody").status_code == 404

    # A restart serves the previous run from disk without processing again.
    restarted = TestClient(create_app(Pipeline(settings, FakeLLM(), filings=[NVDA])))
    assert restarted.get("/api/ingest/status").json()["state"] == "done"
    assert restarted.post("/api/query", json={"question": "Who competes with NVIDIA?"}).json()["mode"] == "hybrid"


def test_unreadable_data_from_an_older_version_means_process_again_not_a_crash(client_and_llm):
    client, _, settings = client_and_llm
    client.post("/api/ingest")
    settings.graph_path.write_text('{"nodes": [], "edges": []}', encoding="utf-8")  # no "aliases": an old file
    restarted = TestClient(create_app(Pipeline(settings, FakeLLM(), filings=[NVDA])))
    status = restarted.get("/api/ingest/status").json()
    assert status["state"] == "idle" and "process the documents again" in status["warnings"][0]
    assert restarted.post("/api/query", json={"question": "Who competes with NVIDIA?"}).status_code == 409


def test_a_run_cut_short_before_the_facts_index_is_not_served(client_and_llm):
    client, _, settings = client_and_llm
    client.post("/api/ingest")
    Pipeline(settings, FakeLLM(), filings=[NVDA])._facts.rebuild({})  # as if it died while refilling the index
    restarted = TestClient(create_app(Pipeline(settings, FakeLLM(), filings=[NVDA])))
    assert restarted.get("/api/ingest/status").json()["state"] == "idle"


def test_blank_questions_and_wild_limits_are_refused(client_and_llm):
    client, _, _ = client_and_llm
    client.post("/api/ingest")
    assert client.post("/api/query", json={"question": "      "}).status_code == 422
    assert client.get("/api/graph/entities", params={"limit": -1}).status_code == 422


def test_a_failed_run_reports_why(settings):
    client = TestClient(create_app(Pipeline(settings, FakeLLM(), filings=[AMD, TSM])))  # no files, no SEC contact
    client.post("/api/ingest")
    status = client.get("/api/ingest/status").json()
    assert status["state"] == "failed" and "SEC_USER_AGENT" in status["error"]
