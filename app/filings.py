"""The document set: four chip makers that name each other as competitors, customers and suppliers.

Three unrelated companies would give three disconnected graphs; these four are tightly linked, which
is what makes a hybrid (graph + text) question answerable.
"""

from app.models import Filing

FILINGS: list[Filing] = [
    Filing(
        ticker="NVDA",
        company="NVIDIA",
        aliases=["NVIDIA Corporation", "Nvidia"],
        cik=1045810,
        form="10-K",
        fiscal_year=2026,
        accession="0001045810-26-000021",
        primary_document="nvda-20260125.htm",
    ),
    Filing(
        ticker="AMD",
        company="AMD",
        aliases=["Advanced Micro Devices", "Advanced Micro Devices, Inc."],
        cik=2488,
        form="10-K",
        fiscal_year=2025,
        accession="0000002488-26-000018",
        primary_document="amd-20251227.htm",
    ),
    Filing(
        ticker="INTC",
        company="Intel",
        aliases=["Intel Corporation"],
        cik=50863,
        form="10-K",
        fiscal_year=2025,
        accession="0000050863-26-000011",
        primary_document="intc-20251227.htm",
        # Intel orders its report its own way and maps it to the Items only in an index at the end.
        own_headings={
            "Our Strategy": "Strategy",
            "Our Business": "Business",
            "Management's Discussion and Analysis": "Management's Discussion and Analysis",
            "Risk Factors": "Risk Factors",
            "Other Key Information": "Executive Officers and Other Key Information",
            "Financial Statements and Supplemental Details": None,
        },
        page_footers=["Our Strategy", "Our Business", "MD&A", "Risk Factors", "Other Key Information"],
    ),
    Filing(
        ticker="TSM",
        company="TSMC",
        aliases=[
            "Taiwan Semiconductor Manufacturing Company Limited",
            "Taiwan Semiconductor Manufacturing Company",
            "Taiwan Semiconductor Manufacturing Co., Ltd.",
            "Taiwan Semiconductor",
        ],
        cik=1046179,
        form="20-F",
        fiscal_year=2025,
        accession="0001628280-26-025362",
        primary_document="tsm-20251231.htm",
    ),
]
