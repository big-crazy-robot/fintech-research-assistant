from app.chunking import chunk_sections
from app.extraction import batches, extract_batch, join_chunks, verify
from app.graph import KnowledgeGraph, canonical_key
from app.models import Chunk, Extraction
from app.sections import cut_sections, html_to_lines
from tests.conftest import AMD, NVDA, TSM, FakeLLM, entity, filing_html, relation


def nvda_chunks() -> list[Chunk]:
    return chunk_sections(NVDA, cut_sections(html_to_lines(filing_html()), "10-K"), 1000, 150)


def build_graph(tmp_path) -> KnowledgeGraph:
    graph = KnowledgeGraph([NVDA, AMD, TSM])
    llm = FakeLLM()
    for batch in batches(nvda_chunks(), 4):
        graph.add_batch(extract_batch(llm, "fake", NVDA, batch, tmp_path))
    graph.merge_surname_only_people()
    return graph


def test_batches_never_mix_sections():
    for batch in batches(nvda_chunks(), 4):
        assert len(batch) <= 4 and len({chunk.section for chunk in batch}) == 1


def test_a_relation_is_kept_only_when_its_quote_is_in_the_text():
    batch = batches(nvda_chunks(), 4)[0]
    extraction = Extraction(
        entities=[],
        relations=[
            relation("Our competitors include Advanced Micro Devices, Inc.", entity("NVIDIA"), "COMPETES_WITH",
                     entity("Advanced Micro Devices, Inc.")),
            relation("NVIDIA agreed to buy Arm", entity("NVIDIA"), "ACQUIRED", entity("Arm")),  # invented quote
            relation("Our competitors include Advanced Micro Devices, Inc.", entity("NVIDIA"), "COMPETES_WITH",
                     entity("Qualcomm")),  # real quote, but the target is not in the text
        ],
    )  # fmt: skip
    result = verify(extraction, NVDA, batch)
    assert [(r.source.name, r.target.name) for r in result.relations] == [("NVIDIA", "Advanced Micro Devices, Inc.")]
    assert result.rejected == 2
    assert result.relations[0].evidence.chunk_id == batch[0].id


def test_quote_check_ignores_case_whitespace_and_curly_quotes():
    batch = [nvda_chunks()[0].model_copy(update={"text": "Our “partners”   include  Arm Holdings plc."})]
    extraction = Extraction(
        entities=[], relations=[relation('our "partners" include arm holdings plc.', entity("NVIDIA"),
                                         "PARTNERS_WITH", entity("Arm Holdings plc"))]
    )  # fmt: skip
    assert len(verify(extraction, NVDA, batch).relations) == 1


def test_join_chunks_removes_the_repeated_overlap_but_not_a_chance_match():
    first = "NVIDIA depends on TSMC for wafers. A disruption in Taiwan would"
    second = "A disruption in Taiwan would harm supply. Demand may change"
    third = "equally fast."  # starts with the letter the text before it ends with: not an overlap
    joined, starts = join_chunks([first, second, third], "\n")
    assert joined == (
        "NVIDIA depends on TSMC for wafers. A disruption in Taiwan would harm supply. Demand may change\nequally fast."
    )
    assert [joined[start:].startswith(text) for start, text in zip(starts, [first, second, third], strict=True)] == [
        True,
        True,
        True,
    ]


def test_a_quote_cut_by_a_chunk_boundary_belongs_to_the_chunk_where_it_starts():
    template = nvda_chunks()[0]
    first = template.model_copy(update={"id": "a", "text": "Demand is cyclical. We rely on Samsung Electronics for"})
    second = template.model_copy(update={"id": "b", "text": "We rely on Samsung Electronics for memory. Prices vary."})
    extraction = Extraction(
        entities=[],
        relations=[
            relation(
                "Demand is cyclical. We rely on Samsung Electronics for memory.",  # whole only once joined
                entity("Samsung Electronics"),
                "SUPPLIES",
                entity("NVIDIA"),
            ),
            relation("Prices vary", entity("NVIDIA"), "INVOLVED_IN", entity("Memory price swings", "Event")),
        ],
    )
    result = verify(extraction, NVDA, [first, second])
    assert [r.evidence.chunk_id for r in result.relations] == ["a", "b"]  # the event's name need not be in the text
    assert result.rejected == 0


def test_a_name_inside_another_word_does_not_ground_a_relation():
    batch = [nvda_chunks()[0].model_copy(update={"text": "This could harm our intellectual property."})]
    quote = "This could harm our intellectual property"
    extraction = Extraction(
        entities=[entity("Intel")],
        relations=[relation(quote, entity("NVIDIA"), "COMPETES_WITH", entity("Arm"))],
    )
    result = verify(extraction, NVDA, batch)
    assert result.relations == [] and result.entities == [] and result.rejected == 1


def test_a_cache_file_cut_short_is_asked_again(tmp_path):
    llm, batch = FakeLLM(), batches(nvda_chunks(), 4)[0]
    first = extract_batch(llm, "fake", NVDA, batch, tmp_path)
    next(tmp_path.glob("*.json")).write_text('{"entities": [', encoding="utf-8")
    assert extract_batch(llm, "fake", NVDA, batch, tmp_path) == first and llm.extract_calls == 2


def test_a_two_word_surname_joins_the_full_name():
    graph = KnowledgeGraph([NVDA])
    for name in ["April Miller Boise", "Ms. Miller Boise", "Boise", "Jensen Huang", "Ann Huang", "Huang"]:
        graph._add_entity(name, "Person", [])
    graph.merge_surname_only_people()
    # "Huang" could be either Huang, so it stays on its own.
    assert sorted(graph.graph.nodes) == [
        "person:ann huang",
        "person:april miller boise",
        "person:huang",
        "person:jensen huang",
    ]


def test_extraction_is_cached_on_disk(tmp_path):
    llm, batch = FakeLLM(), batches(nvda_chunks(), 4)[0]
    first = extract_batch(llm, "fake", NVDA, batch, tmp_path)
    second = extract_batch(llm, "fake", NVDA, batch, tmp_path)
    assert llm.extract_calls == 1 and first == second


def test_names_of_one_company_resolve_to_one_key():
    aliases = {"advanced micro devices": "amd", "amd": "amd"}
    assert canonical_key("Advanced Micro Devices, Inc.", "Company", aliases) == "amd"
    assert canonical_key("AMD", "Company", aliases) == "amd"
    assert canonical_key("Intel Corporation", "Company", {}) == canonical_key("Intel", "Company", {}) == "intel"
    assert canonical_key("Mr. Huang", "Person", {}) == "huang"


def test_short_names_introduced_by_the_reports_are_learned():
    graph = KnowledgeGraph([NVDA, AMD, TSM])
    graph.learn_short_names(
        [
            "GlobalFoundries Inc. (GF)",
            "Taiwan Semiconductor Manufacturing Company Limited (TSMC)",  # already an issuer alias
            "Advanced Micro Devices, Inc. (the “Company”)",  # not a name
            "Alpha Corp. (ABC)",
            "Another Business Co. (ABC)",  # the same short name for two companies: ambiguous
        ]
    )
    key = lambda name: canonical_key(name, "Company", graph._aliases)  # noqa: E731
    assert key("GF") == key("GlobalFoundries Inc. (GF)") == key("GlobalFoundries") == "globalfoundries"
    assert key("Taiwan Semiconductor Manufacturing Company Limited (TSMC)") == "tsmc"
    assert "the" not in graph._aliases and key("ABC") == "abc"
    assert key("ASML Holding N.V.") == "asml" and key("Intel's") == "intel"
    graph.learn_short_names(["Institute of Electrical and Electronics Engineers (the “IEEE”)"])
    assert key("IEEE") == "institute of electrical and electronics engineers"


def test_graph_merges_aliases_and_collects_evidence(tmp_path):
    graph = build_graph(tmp_path)
    assert "company:taiwan semiconductor manufacturing" not in graph.graph  # merged into the issuer
    supplies = [fact for fact in graph.facts_about("company:tsmc") if fact.relation == "SUPPLIES"]
    assert len(supplies) == 1 and supplies[0].statement == "TSMC supplies NVIDIA"
    assert len(supplies[0].evidence) == 2  # stated in Business and in Risk Factors: one edge, two quotes
    assert graph.entity("company:amd").name == "AMD" and graph.entity("company:amd").cik == 2488
    assert "person:huang" not in graph.graph  # "Mr. Huang" joined "Jensen Huang"
    assert "Mr. Huang" in graph.entity("person:jensen huang").aliases


def test_linking_finds_entities_by_any_of_their_names(tmp_path):
    graph = build_graph(tmp_path)
    assert graph.link("Who supplies Nvidia?") == ["company:nvidia"]
    assert set(graph.link("How are Advanced Micro Devices and TSMC connected?")) == {"company:amd", "company:tsmc"}
    assert graph.link("What does Huang run?") == ["person:jensen huang"]
    assert graph.link("What is the outlook for memory prices?") == []


def test_two_hop_connection_goes_through_the_shared_neighbour(tmp_path):
    graph = build_graph(tmp_path)
    statements = {fact.statement for fact in graph.facts_connecting("company:amd", "company:tsmc")}
    assert statements == {"NVIDIA competes with AMD", "TSMC supplies NVIDIA"}


def test_graph_survives_save_and_load(tmp_path):
    graph = build_graph(tmp_path)
    graph.save(tmp_path / "graph.json")
    loaded = KnowledgeGraph([NVDA, AMD, TSM])
    loaded.load(tmp_path / "graph.json")
    assert loaded.entities() == graph.entities()
    assert loaded.facts_about("company:nvidia") == graph.facts_about("company:nvidia")
