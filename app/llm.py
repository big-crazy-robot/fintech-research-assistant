"""The only place that talks to a language model.

The rest of the code sees two operations — extract structured data, write an answer — and never a
provider. Behind them is LangChain's universal model initialization, so switching provider is a
change of LLM_PROVIDER / model ids in `.env` plus installing that provider's `langchain-*` package.
"""

from typing import Protocol, TypeVar

from langchain.chat_models import init_chat_model
from pydantic import BaseModel

from app.config import Settings

SchemaT = TypeVar("SchemaT", bound=BaseModel)


class LLM(Protocol):
    def extract(self, system: str, user: str, schema: type[SchemaT]) -> SchemaT:
        """Return an instance of `schema` filled from the text (schema-constrained output)."""
        ...

    def answer(self, system: str, user: str) -> str:
        """Return free text."""
        ...


class LangChainLLM:
    def __init__(self, settings: Settings):
        options = {"base_url": settings.llm_base_url} if settings.llm_base_url else {}
        self._extract_model = init_chat_model(
            settings.llm_extract_model, model_provider=settings.llm_provider, **options
        )
        self._answer_model = init_chat_model(settings.llm_answer_model, model_provider=settings.llm_provider, **options)

    def extract(self, system: str, user: str, schema: type[SchemaT]) -> SchemaT:
        structured = self._extract_model.with_structured_output(schema)
        return structured.invoke([("system", system), ("user", user)])

    def answer(self, system: str, user: str) -> str:
        return str(self._answer_model.invoke([("system", system), ("user", user)]).text)
