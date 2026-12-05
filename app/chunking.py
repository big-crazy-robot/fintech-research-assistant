"""Split section text into passages small enough for the embedding model."""

from langchain_text_splitters import RecursiveCharacterTextSplitter

from app.models import Chunk, Filing


def chunk_sections(filing: Filing, sections: dict[str, str], chunk_size: int, chunk_overlap: int) -> list[Chunk]:
    # Splits on paragraph breaks first, then sentences, then spaces, so a passage rarely ends
    # mid-sentence. keep_separator="end" leaves the full stop with the sentence it closes; the
    # default would open the next passage with ". ".
    splitter = RecursiveCharacterTextSplitter(
        chunk_size=chunk_size, chunk_overlap=chunk_overlap, separators=["\n", ". ", " ", ""], keep_separator="end"
    )
    chunks: list[Chunk] = []
    for section_number, (section, text) in enumerate(sections.items(), start=1):
        for position, passage in enumerate(splitter.split_text(text)):
            chunks.append(
                Chunk(
                    id=f"{filing.doc_id}:s{section_number}:{position:04d}",
                    doc_id=filing.doc_id,
                    ticker=filing.ticker,
                    company=filing.company,
                    form=filing.form,
                    fiscal_year=filing.fiscal_year,
                    section=section,
                    position=position,
                    text=passage,
                )
            )
    return chunks
