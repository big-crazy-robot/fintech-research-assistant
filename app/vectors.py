"""A vector index: ChromaDB on disk, with its built-in embedding model (all-MiniLM-L6-v2, ONNX).

Two are kept: one of report passages, one of graph facts written out as sentences.
"""

from collections.abc import Callable
from pathlib import Path

import chromadb
from chromadb.config import Settings as ChromaSettings

BATCH = 64


class VectorIndex:
    def __init__(self, path: Path, collection: str):
        path.mkdir(parents=True, exist_ok=True)
        self._client = chromadb.PersistentClient(path=str(path), settings=ChromaSettings(anonymized_telemetry=False))
        self._name = collection
        self._collection = self._open()

    def _open(self):
        return self._client.get_or_create_collection(self._name, configuration={"hnsw": {"space": "cosine"}})

    def count(self) -> int:
        return self._collection.count()

    def rebuild(
        self, texts: dict[str, str], on_progress: Callable[[int, int], None] = lambda done, total: None
    ) -> None:
        """Replace the whole index with {id: text}, so nothing from an earlier run can linger."""
        self._client.delete_collection(self._name)
        self._collection = self._open()
        ids = list(texts)
        for start in range(0, len(ids), BATCH):
            batch = ids[start : start + BATCH]
            self._collection.add(ids=batch, documents=[texts[item_id] for item_id in batch])
            on_progress(min(start + BATCH, len(ids)), len(ids))

    def search(self, query: str, k: int, only_ids: list[str] | None = None) -> list[tuple[str, float]]:
        """Return (id, cosine distance) pairs, nearest first; `only_ids` restricts the search to those ids."""
        if self.count() == 0 or k < 1 or only_ids == []:
            return []
        result = self._collection.query(query_texts=[query], n_results=k, ids=only_ids, include=["distances"])
        return list(zip(result["ids"][0], result["distances"][0], strict=True))
