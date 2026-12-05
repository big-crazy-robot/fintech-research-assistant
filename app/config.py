"""Settings, read from the environment (and from `.env` when it exists)."""

from functools import lru_cache
from pathlib import Path

from dotenv import load_dotenv
from pydantic_settings import BaseSettings, SettingsConfigDict

# Load `.env` into the process environment rather than into Settings only: every LangChain
# integration then finds its own key (OPENAI_API_KEY, ...) and no provider name appears in our code.
load_dotenv()


class Settings(BaseSettings):
    model_config = SettingsConfigDict(extra="ignore")

    # LLM: any provider LangChain's init_chat_model knows; only langchain-openai is installed.
    llm_provider: str = "openai"
    llm_extract_model: str = "gpt-6-luna"  # cheap: runs once per batch of chunks
    llm_answer_model: str = "gpt-6.2-sol"  # stronger: runs once per question
    llm_base_url: str | None = None  # an OpenAI-compatible server (LM Studio, vLLM, ...)

    # The SEC serves filings only to clients that declare a contact: "Name email@example.com".
    sec_user_agent: str = ""

    data_dir: Path = Path("data")

    # The built-in embedding model reads at most 256 tokens (about 1000 characters of English).
    chunk_size: int = 1000
    chunk_overlap: int = 150

    extract_batch_chunks: int = 4  # neighbouring chunks sent to the LLM in one extraction call
    extract_concurrency: int = 8

    top_k_chunks: int = 8
    max_graph_facts: int = 12

    @property
    def raw_dir(self) -> Path:
        return self.data_dir / "raw"

    @property
    def chunks_path(self) -> Path:
        return self.data_dir / "processed" / "chunks.jsonl"

    @property
    def chroma_dir(self) -> Path:
        return self.data_dir / "chroma"

    @property
    def graph_path(self) -> Path:
        return self.data_dir / "graph" / "graph.json"

    @property
    def extract_cache_dir(self) -> Path:
        return self.data_dir / "cache" / "extract"


@lru_cache
def get_settings() -> Settings:
    return Settings()
