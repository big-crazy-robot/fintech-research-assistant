"""REST API. Everything under /api; the built frontend (frontend/dist) is served at /."""

from pathlib import Path
from typing import Annotated

from fastapi import BackgroundTasks, FastAPI, HTTPException, Query
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, StringConstraints

from app.config import get_settings
from app.llm import LangChainLLM
from app.models import Entity, EntityType, Fact, IngestStatus, QueryResponse
from app.pipeline import Pipeline

FRONTEND_DIR = Path(__file__).parent.parent / "frontend" / "dist"


class QueryRequest(BaseModel):
    # Stripped before it is measured, so a question of spaces is refused.
    question: Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=1000)]


class DocumentInfo(BaseModel):
    doc_id: str
    label: str
    url: str


class EntityDetail(BaseModel):
    entity: Entity
    facts: list[Fact]


def create_app(pipeline: Pipeline | None = None) -> FastAPI:
    """`pipeline` is injected by tests; the real one is built from the environment."""
    if pipeline is None:
        settings = get_settings()
        pipeline = Pipeline(settings, LangChainLLM(settings))

    app = FastAPI(title="Fintech Research Assistant", version="0.1.0")

    def require_ready() -> None:
        if not pipeline.ready:
            raise HTTPException(409, "The documents are not processed yet: POST /api/ingest and wait for it.")

    @app.get("/api/health")
    def health() -> dict[str, str]:
        return {"status": "ok"}

    @app.get("/api/documents")
    def documents() -> list[DocumentInfo]:
        return [DocumentInfo(doc_id=f.doc_id, label=f.label, url=f.url) for f in pipeline.filings]

    @app.post("/api/ingest", status_code=202)
    def ingest(background: BackgroundTasks) -> IngestStatus:
        if not pipeline.try_start():
            raise HTTPException(409, "Processing is already running.")
        background.add_task(pipeline.run)
        return pipeline.status

    @app.get("/api/ingest/status")
    def ingest_status() -> IngestStatus:
        return pipeline.status

    @app.post("/api/query")
    def query(request: QueryRequest) -> QueryResponse:
        require_ready()
        return pipeline.engine().answer(request.question)

    @app.get("/api/graph/entities")
    def graph_entities(type: EntityType | None = None, limit: Annotated[int, Query(ge=1, le=500)] = 50) -> list[Entity]:
        require_ready()
        return pipeline.graph.entities(type)[:limit]

    @app.get("/api/graph/entities/{entity_id:path}")
    def graph_entity(entity_id: str) -> EntityDetail:
        require_ready()
        if entity_id not in pipeline.graph.graph:
            raise HTTPException(404, f"No entity with id {entity_id!r}.")
        return EntityDetail(entity=pipeline.graph.entity(entity_id), facts=pipeline.graph.facts_about(entity_id))

    if FRONTEND_DIR.exists():
        app.mount("/", StaticFiles(directory=FRONTEND_DIR, html=True), name="frontend")
    else:

        @app.get("/")
        def frontend_not_built() -> dict[str, str]:
            return {"detail": "The page is not built: run `npm install && npm run build` in frontend/. API docs: /docs"}

    return app
