"""Shared fixtures: a miniature 10-K, and a fake model so tests never call a provider."""

import pytest

from app.config import Settings
from app.models import ExtractedEntity, ExtractedRelation, Extraction, Filing, QuestionFocus

FILLER = "The semiconductor industry is cyclical and demand for our products may change quickly. "

BUSINESS = (
    "We design graphics processors. Our GPUs are manufactured by Taiwan Semiconductor Manufacturing Company Limited. "
    "Our competitors include Advanced Micro Devices, Inc. and Intel Corporation. "
    "Jensen Huang is our President and Chief Executive Officer. " + FILLER * 45
)
RISKS = "We depend on TSMC for wafers, and a disruption there would hurt Mr. Huang's plans. " + FILLER * 45
MDNA = "Revenue grew because data center demand for the GeForce and Blackwell products was strong. " + FILLER * 45


def filing_html(business: str = BUSINESS, risks: str = RISKS, mdna: str = MDNA) -> bytes:
    return f"""<html><head><title>10-K</title><style>p {{}}</style></head><body>
    <div style="display:none">hidden xbrl facts that are not report text</div>
    <div>Table of Contents</div>
    <table><tr><td>Item 1.</td><td>Business</td><td>4</td></tr>
           <tr><td>Item 1A.</td><td>Risk Factors</td><td>9</td></tr>
           <tr><td>Item 7.</td><td>Management's Discussion and Analysis</td><td>30</td></tr></table>
    <div><span>Item 1.</span> <span>Business</span></div><p>{business}</p>
    <div>12</div>
    <div>Item 1A. Risk Factors</div><p>{risks}</p>
    <div>Item 1B. Unresolved Staff Comments</div><p>None.</p>
    <div>Item 7. Management's Discussion and Analysis</div><p>{mdna}</p>
    <table><tr><td>Revenue</td><td>$</td><td>130,497</td></tr></table>
    <div>Item 8. Financial Statements</div><p>Numbers.</p>
    </body></html>""".encode()


NVDA = Filing(ticker="NVDA", company="NVIDIA", aliases=["NVIDIA Corporation"], cik=1045810, form="10-K",
              fiscal_year=2026, accession="0001045810-26-000021", primary_document="nvda.htm")  # fmt: skip
AMD = Filing(ticker="AMD", company="AMD", aliases=["Advanced Micro Devices", "Advanced Micro Devices, Inc."], cik=2488,
             form="10-K", fiscal_year=2025, accession="0000002488-26-000018", primary_document="amd.htm")  # fmt: skip
TSM = Filing(ticker="TSM", company="TSMC", aliases=["Taiwan Semiconductor Manufacturing Company Limited"],
             cik=1046179, form="20-F", fiscal_year=2025, accession="0001628280-26-025362",
             primary_document="tsm.htm")  # fmt: skip


def entity(name: str, type_: str = "Company") -> ExtractedEntity:
    return ExtractedEntity(name=name, type=type_)


def relation(evidence: str, source: ExtractedEntity, kind: str, target: ExtractedEntity, detail=None):
    return ExtractedRelation(evidence=evidence, source=source, relation=kind, target=target, detail=detail)


class FakeLLM:
    """Extracts a fixed set of relations from any passage that contains their quote."""

    KNOWN = [
        relation("Our GPUs are manufactured by Taiwan Semiconductor Manufacturing Company Limited",
                 entity("Taiwan Semiconductor Manufacturing Company Limited"), "SUPPLIES", entity("NVIDIA")),
        relation("Our competitors include Advanced Micro Devices, Inc. and Intel Corporation",
                 entity("NVIDIA"), "COMPETES_WITH", entity("Advanced Micro Devices, Inc.")),
        relation("Jensen Huang is our President and Chief Executive Officer",
                 entity("Jensen Huang", "Person"), "EXECUTIVE_OF", entity("NVIDIA"),
                 "President and Chief Executive Officer"),
        relation("We depend on TSMC for wafers", entity("TSMC"), "SUPPLIES", entity("NVIDIA")),
    ]  # fmt: skip

    def __init__(self, answer: str = "NVIDIA names AMD as a competitor [1]."):
        self.extract_calls = 0
        self.prompts: list[str] = []
        self._answer = answer

    def extract(self, system, user, schema):
        if schema is QuestionFocus:
            return QuestionFocus(relations=["EXECUTIVE_OF"] if "executive" in user else [])
        self.extract_calls += 1
        found = [known for known in self.KNOWN if known.evidence in user]
        invented = relation("A sentence that is nowhere in the text", entity("NVIDIA"), "ACQUIRED", entity("Arm"))
        people = [entity("Mr. Huang", "Person")] if "Mr. Huang" in user else []
        return Extraction(entities=people, relations=[*found, invented])

    def answer(self, system, user):
        self.prompts.append(user)
        return self._answer


@pytest.fixture
def settings(tmp_path) -> Settings:
    return Settings(data_dir=tmp_path, sec_user_agent="", extract_concurrency=2)
