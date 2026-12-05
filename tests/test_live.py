"""Calls the real provider. Skipped by default; run with: uv run pytest -m live"""

import pytest

from app.config import get_settings
from app.extraction import SYSTEM_PROMPT, verify
from app.llm import LangChainLLM
from app.models import Chunk, Extraction
from tests.conftest import NVDA

pytestmark = pytest.mark.live


def test_real_model_returns_a_valid_extraction_whose_relations_pass_the_evidence_check():
    text = "Our competitors include Advanced Micro Devices, Inc. Colette Kress is our Chief Financial Officer."
    chunk = Chunk(id="c1", doc_id=NVDA.doc_id, ticker="NVDA", company="NVIDIA", form="10-K", fiscal_year=2026,
                  section="Business", position=0, text=text)  # fmt: skip
    user = f'Report: 10-K annual report of NVIDIA. "We" and "our" mean NVIDIA.\n\n<passage>\n{text}\n</passage>'
    extraction = LangChainLLM(get_settings()).extract(SYSTEM_PROMPT, user, Extraction)
    kept = {(r.source.name, r.relation, r.target.name) for r in verify(extraction, NVDA, [chunk]).relations}
    assert ("NVIDIA", "COMPETES_WITH", "Advanced Micro Devices, Inc.") in kept
    assert ("Colette Kress", "EXECUTIVE_OF", "NVIDIA") in kept
