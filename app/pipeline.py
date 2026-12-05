"""The ingestion pipeline and the state the API serves from.

download -> cut sections -> chunk -> embed (vector index) -> extract (LLM) -> build graph.
A run takes minutes, so it happens in a background thread and reports its stage through `status`.
"""

import logging
import threading
from concurrent.futures import ThreadPoolExecutor, as_completed

from app.chunking import chunk_sections
from app.config import Settings
from app.edgar import ensure_downloaded
from app.extraction import BatchResult, batches, extract_batch
from app.filings import FILINGS
from app.graph import KnowledgeGraph
from app.llm import LLM
from app.models import Chunk, Filing, IngestStatus
from app.query import QueryEngine
from app.sections import cut_sections, drop_page_footers, html_to_lines
from app.vectors import VectorIndex

logger = logging.getLogger(__name__)


class Pipeline:
    def __init__(self, settings: Settings, llm: LLM, filings: list[Filing] = FILINGS):
        self.settings = settings
        self.filings = filings
        self._llm = llm
        self._passages = VectorIndex(settings.chroma_dir, "passages")
        self._facts = VectorIndex(settings.chroma_dir, "facts")
        self._graph = KnowledgeGraph(filings)
        self._chunks: dict[str, Chunk] = {}
        self._lock = threading.Lock()
        self.status = IngestStatus()
        self._load_previous_run()

    def _load_previous_run(self) -> None:
        """After a restart, serve what the last completed run left on disk."""
        if not (self.settings.chunks_path.exists() and self.settings.graph_path.exists() and self._passages.count()):
            return
        try:
            lines = self.settings.chunks_path.read_text(encoding="utf-8").splitlines()
            self._chunks = {chunk.id: chunk for chunk in map(Chunk.model_validate_json, lines)}
            self._graph.load(self.settings.graph_path)
            # The graph file is written last, so with it present the indexes must be complete.
            if self._passages.count() != len(self._chunks) or self._facts.count() != len(self._graph.facts()):
                raise ValueError("the vector indexes do not match the passages and the graph")
        except (KeyError, ValueError) as error:
            # Files of an older version of the code, or of a run that was cut short: say so and
            # start clean, never half-loaded.
            logger.warning("The previous run on disk could not be read: %r", error)
            self._chunks, self._graph = {}, KnowledgeGraph(self.filings)
            self.status = IngestStatus(
                warnings=["The data of the previous run could not be read; process the documents again."]
            )
            return
        self.status = IngestStatus(
            state="done",
            stage="Loaded from the previous run",
            documents=len({chunk.doc_id for chunk in self._chunks.values()}),
            chunks=len(self._chunks),
            entities=self._graph.graph.number_of_nodes(),
            relations=self._graph.graph.number_of_edges(),
        )

    @property
    def ready(self) -> bool:
        return self.status.state == "done"

    @property
    def graph(self) -> KnowledgeGraph:
        return self._graph

    def engine(self) -> QueryEngine:
        return QueryEngine(
            self._llm,
            self._passages,
            self._facts,
            self._graph,
            self._chunks,
            self.settings.top_k_chunks,
            self.settings.max_graph_facts,
        )

    def try_start(self) -> bool:
        """Mark a run as started; False when one is already running."""
        with self._lock:
            if self.status.state == "running":
                return False
            self.status = IngestStatus(state="running", stage="Starting")
            return True

    def run(self) -> None:
        """One full run. Call `try_start()` first; any failure ends in `status.state == "failed"`."""
        try:
            chunks = self._prepare_chunks()
            self._embed(chunks)
            graph = self._build_graph(chunks)
            self._chunks = {chunk.id: chunk for chunk in chunks}
            self._graph = graph
            self.status.entities = graph.graph.number_of_nodes()
            self.status.relations = graph.graph.number_of_edges()
            self.status.stage, self.status.progress, self.status.state = "Done", "", "done"
        except Exception as error:
            logger.exception("Ingestion failed")
            self.status.error = f"{type(error).__name__}: {error}"
            self.status.state = "failed"

    def _stage(self, stage: str, progress: str = "") -> None:
        self.status.stage, self.status.progress = stage, progress

    def _prepare_chunks(self) -> list[Chunk]:
        chunks: list[Chunk] = []
        for number, filing in enumerate(self.filings, start=1):
            self._stage("Downloading and cutting the filings", f"{number}/{len(self.filings)}: {filing.label}")
            path = ensure_downloaded(filing, self.settings.raw_dir, self.settings.sec_user_agent)
            lines = drop_page_footers(html_to_lines(path.read_bytes()), filing.page_footers)
            sections = cut_sections(lines, filing.form, filing.own_headings)
            chunks += chunk_sections(filing, sections, self.settings.chunk_size, self.settings.chunk_overlap)
        self.settings.chunks_path.parent.mkdir(parents=True, exist_ok=True)
        self.settings.chunks_path.write_text("\n".join(chunk.model_dump_json() for chunk in chunks), encoding="utf-8")
        self.status.documents, self.status.chunks = len(self.filings), len(chunks)
        return chunks

    def _embed(self, chunks: list[Chunk]) -> None:
        self._stage("Building the vector index", f"0/{len(chunks)} passages")
        self._passages.rebuild(
            {chunk.id: chunk.embedding_text for chunk in chunks},
            lambda done, total: self._stage("Building the vector index", f"{done}/{total} passages"),
        )

    def _build_graph(self, chunks: list[Chunk]) -> KnowledgeGraph:
        filing_of = {filing.doc_id: filing for filing in self.filings}
        work = batches(chunks, self.settings.extract_batch_chunks)
        self._stage("Extracting entities and relations", f"0/{len(work)} batches")

        def extract(batch: list[Chunk]) -> BatchResult:
            return extract_batch(
                self._llm,
                self.settings.llm_extract_model,
                filing_of[batch[0].doc_id],
                batch,
                self.settings.extract_cache_dir,
            )

        results: list[BatchResult] = []
        first_error = ""
        with ThreadPoolExecutor(self.settings.extract_concurrency) as pool:
            futures = [pool.submit(extract, batch) for batch in work]
            for done, future in enumerate(as_completed(futures), start=1):
                try:
                    results.append(future.result())
                except Exception as error:  # one bad call must not lose the other batches
                    logger.warning("Extraction batch failed: %s", error)
                    self.status.failed_batches += 1
                    first_error = first_error or f"{type(error).__name__}: {error}"
                self._stage("Extracting entities and relations", f"{done}/{len(work)} batches")

        if work and not results:
            raise RuntimeError(f"Every extraction call failed. First error: {first_error}")
        if self.status.failed_batches:
            self.status.warnings.append(
                f"{self.status.failed_batches} of {len(work)} extraction calls failed, so the graph is "
                f"missing facts from those passages. First error: {first_error}"
            )

        self._stage("Building the graph")
        graph = KnowledgeGraph(self.filings)
        graph.learn_short_names(
            [
                entity.name
                for result in results
                for entity in [*result.entities, *(end for r in result.relations for end in (r.source, r.target))]
                if entity.type == "Company"
            ]
        )
        # as_completed returns in finishing order; sort so the same input always gives the same graph.
        for result in sorted(results, key=lambda result: result.model_dump_json()):
            graph.add_batch(result)
        graph.merge_surname_only_people()
        # Each fact is also indexed as a sentence, so the query engine can rank facts by meaning.
        self._facts.rebuild({fact.id: fact.search_text for fact in graph.facts()})
        # Written last: after a restart, a graph file means every step before it finished.
        graph.save(self.settings.graph_path)
        self.status.rejected_relations = sum(result.rejected for result in results)
        return graph
