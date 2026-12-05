"""Domain models shared by the pipeline, the query engine and the API."""

from typing import Literal

from pydantic import BaseModel, Field, computed_field

EntityType = Literal["Company", "Person", "Product", "Location", "Event"]
RelationType = Literal[
    "COMPETES_WITH",
    "SUPPLIES",
    "PARTNERS_WITH",
    "ACQUIRED",
    "INVESTED_IN",
    "EXECUTIVE_OF",
    "DIRECTOR_OF",
    "PRODUCES",
    "OPERATES_IN",
    "INVOLVED_IN",
]

# How each relation reads in a sentence: used in answers' sources and to embed facts for search.
RELATION_PHRASE: dict[str, str] = {
    "COMPETES_WITH": "competes with",
    "SUPPLIES": "supplies",
    "PARTNERS_WITH": "partners with",
    "ACQUIRED": "acquired",
    "INVESTED_IN": "invested in",
    "EXECUTIVE_OF": "is an executive of",
    "DIRECTOR_OF": "is a director of",
    "PRODUCES": "produces",
    "OPERATES_IN": "operates in",
    "INVOLVED_IN": "was involved in",
}


class Filing(BaseModel):
    """One annual report on SEC EDGAR."""

    ticker: str
    company: str  # the short name used in answers and as the graph node name
    aliases: list[str]  # other names the same issuer goes by
    cik: int  # the SEC's permanent company id
    form: Literal["10-K", "20-F"]
    fiscal_year: int
    accession: str
    primary_document: str
    # Only for a report that does not follow the form's "Item N" order: see sections.cut_sections.
    own_headings: dict[str, str | None] | None = None
    page_footers: list[str] = []  # running footers to drop: each is followed by a page number

    @property
    def doc_id(self) -> str:
        return f"{self.ticker}-{self.form}-{self.fiscal_year}"

    @property
    def url(self) -> str:
        folder = self.accession.replace("-", "")
        return f"https://www.sec.gov/Archives/edgar/data/{self.cik}/{folder}/{self.primary_document}"

    @property
    def label(self) -> str:
        return f"{self.company} {self.form} FY{self.fiscal_year}"


class Chunk(BaseModel):
    """A passage of one filing section; the unit that is embedded, searched and cited."""

    id: str
    doc_id: str
    ticker: str
    company: str
    form: str
    fiscal_year: int
    section: str
    position: int
    text: str

    @property
    def label(self) -> str:
        return f"{self.company} {self.form} FY{self.fiscal_year}, {self.section}"

    @property
    def embedding_text(self) -> str:
        # Filings say "we", not the company's name, so the origin is embedded with the passage.
        return f"{self.label}\n{self.text}"


# --- What the LLM returns for one batch of chunks (strict structured output) ---


class ExtractedEntity(BaseModel):
    name: str = Field(description="The name as written in the text, in its fullest form used there.")
    type: EntityType


class ExtractedRelation(BaseModel):
    # The quote comes first on purpose: fields are generated in order, so the model has to find
    # the supporting sentence before it commits to a relation.
    evidence: str = Field(description="A verbatim quote from the text that states this relation.")
    source: ExtractedEntity
    relation: RelationType
    target: ExtractedEntity
    detail: str | None = Field(description="A job title, product area, date or amount; null if none.")


class Extraction(BaseModel):
    entities: list[ExtractedEntity]
    relations: list[ExtractedRelation]


# --- Graph ---


class Evidence(BaseModel):
    chunk_id: str
    quote: str


class Entity(BaseModel):
    id: str
    name: str
    type: EntityType
    aliases: list[str]
    mentions: list[str]  # chunk ids
    cik: int | None = None


class Fact(BaseModel):
    """One edge of the graph, with the passages that state it."""

    source_id: str
    source: str
    relation: RelationType
    target_id: str
    target: str
    detail: str | None
    evidence: list[Evidence]

    @property
    def id(self) -> str:
        return f"{self.source_id}|{self.relation}|{self.target_id}"

    @computed_field
    @property
    def statement(self) -> str:
        detail = f" ({self.detail})" if self.detail else ""
        return f"{self.source} {RELATION_PHRASE[self.relation]} {self.target}{detail}"

    @property
    def search_text(self) -> str:
        """What the fact is found by: the statement plus the sentence that states it.

        The statement alone is too thin — "TSMC supplies AMD" barely resembles "who manufactures
        AMD's chips?" until the quote ("we rely on TSMC to manufacture wafers ...") is beside it.
        """
        return f"{self.statement}. {self.evidence[0].quote}"


# --- Query ---


class Source(BaseModel):
    """One numbered item of the context the answer model sees; [n] in the answer points here."""

    n: int
    kind: Literal["graph", "text"]
    label: str  # "NVIDIA 10-K FY2026, Risk Factors"
    doc_id: str
    chunk_id: str
    text: str  # the evidence quote (graph) or the passage (text)
    fact: str | None = None  # "NVIDIA competes with AMD" for graph sources
    cited: bool = False


class QuestionFocus(BaseModel):
    """Which kinds of graph fact a question is about (structured output of the question-reading step)."""

    relations: list[RelationType] = Field(description="The relations whose facts would help answer the question.")


class LinkedEntity(BaseModel):
    id: str
    name: str
    type: EntityType


class QueryResponse(BaseModel):
    question: str
    answer: str
    mode: Literal["hybrid", "vector_only"]
    entities: list[LinkedEntity]
    relations: list[RelationType]  # the kinds of fact the question was read as asking for
    sources: list[Source]
    warnings: list[str]


# --- Ingestion status ---


class IngestStatus(BaseModel):
    state: Literal["idle", "running", "done", "failed"] = "idle"
    stage: str = ""
    progress: str = ""
    error: str | None = None
    documents: int = 0
    chunks: int = 0
    entities: int = 0
    relations: int = 0
    rejected_relations: int = 0  # dropped by the evidence check
    failed_batches: int = 0  # extraction calls that raised; their chunks have no graph facts
    warnings: list[str] = Field(default_factory=list)
