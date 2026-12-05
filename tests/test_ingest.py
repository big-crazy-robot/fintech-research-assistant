import pytest

from app.chunking import chunk_sections
from app.edgar import DownloadError, ensure_downloaded
from app.sections import SectionError, cut_sections, drop_page_footers, html_to_lines
from tests.conftest import NVDA, filing_html


def test_lines_skip_hidden_blocks_and_page_numbers_and_keep_table_rows_whole():
    lines = html_to_lines(filing_html())
    assert not any("hidden xbrl" in line for line in lines)
    assert "12" not in lines and "Table of Contents" not in lines
    assert "Revenue $ 130,497" in lines
    assert "Item 1. Business" in lines  # a heading split across spans is one line


def test_sections_come_from_the_body_not_the_table_of_contents():
    sections = cut_sections(html_to_lines(filing_html()), "10-K")
    assert list(sections) == ["Business", "Risk Factors", "Management's Discussion and Analysis"]
    assert sections["Business"].startswith("We design graphics processors")
    assert "We depend on TSMC" in sections["Risk Factors"]
    assert "Unresolved Staff Comments" not in sections["Risk Factors"]
    assert "Revenue $ 130,497" in sections["Management's Discussion and Analysis"]


def test_a_missing_section_is_an_error_not_an_empty_result():
    with pytest.raises(SectionError, match="Risk Factors"):
        cut_sections(html_to_lines(filing_html(risks="Too short.")), "10-K")


def test_a_report_with_its_own_layout_is_cut_by_its_own_headings():
    body = "Intel designs and manufactures processors. " * 100
    lines = [
        "Our Business 6",
        "Risk Factors 37",
        "Our Business",
        body,
        "Risk Factors",
        body,
        "Financial Statements",
        "x",
    ]
    sections = cut_sections(
        lines, "10-K", {"Our Business": "Business", "Risk Factors": "Risk Factors", "Financial Statements": None}
    )
    assert list(sections) == ["Business", "Risk Factors"] and sections["Risk Factors"] == body


def test_chunks_fit_the_embedding_window_and_have_stable_ids():
    sections = cut_sections(html_to_lines(filing_html()), "10-K")
    chunks = chunk_sections(NVDA, sections, chunk_size=1000, chunk_overlap=150)
    assert all(len(chunk.text) <= 1000 for chunk in chunks)
    assert chunks[0].id == "NVDA-10-K-2026:s1:0000"
    assert len({chunk.id for chunk in chunks}) == len(chunks)
    assert chunks[0].embedding_text.startswith("NVIDIA 10-K FY2026, Business\n")


def test_download_without_a_declared_contact_explains_what_to_set(tmp_path):
    with pytest.raises(DownloadError, match="SEC_USER_AGENT"):
        ensure_downloaded(NVDA, tmp_path, user_agent=" ")


def test_a_passage_never_starts_with_the_full_stop_of_the_previous_sentence():
    text = " ".join(f"Sentence number {n} says something about supply and demand." for n in range(200))
    chunks = chunk_sections(NVDA, {"Business": text}, 300, 50)
    assert len(chunks) > 10 and all(chunk.text[0].isalpha() for chunk in chunks)
    assert all(chunk.text.endswith(".") for chunk in chunks)


def test_running_page_footers_are_dropped_and_nothing_else():
    lines = ["Our Business 17", "Our Business", "Our Business sold 17", "MD&A 36", "We shipped 36"]
    assert drop_page_footers(lines, ["Our Business", "MD&A"]) == [
        "Our Business",
        "Our Business sold 17",
        "We shipped 36",
    ]
    assert drop_page_footers(lines, []) == lines
