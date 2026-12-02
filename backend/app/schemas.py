from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


class SearchRequest(BaseModel):
    query: str = Field(min_length=1, max_length=2000)
    document_ids: list[str] = Field(min_length=1, max_length=10)
    mode: Literal["semantic", "keyword", "hybrid"] = "hybrid"

    @field_validator("query")
    @classmethod
    def trim_query(cls, value):
        if not value.strip():
            raise ValueError("Enter a question or search term.")
        return value.strip()


class AnswerRequest(BaseModel):
    question: str = Field(min_length=1, max_length=2000)
    document_ids: list[str] = Field(min_length=1, max_length=10)

    @field_validator("question")
    @classmethod
    def trim_question(cls, value):
        if not value.strip():
            raise ValueError("Enter a question.")
        return value.strip()


class NoteRequest(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    text: str = Field(min_length=1, max_length=500000)


# Every output property is required, including empty lists. This is Groq's strict schema contract.
class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Evidence(StrictModel):
    source_id: str
    quote: str


class Claim(StrictModel):
    text: str
    evidence: list[Evidence]


class Draft(StrictModel):
    status: Literal["answered", "partial", "not_found", "needs_clarification", "conflicting_sources"]
    claims: list[Claim]
    missing_information: list[str]
    clarification: str


class Verdict(StrictModel):
    claim_index: int
    supported: bool


class Verification(StrictModel):
    verdicts: list[Verdict]
    coverage: Literal["complete", "partial", "none", "conflicting"]
    missing_information: list[str]


class SectionSummary(StrictModel):
    title: str
    claims: list[Claim]


class CombinedSection(StrictModel):
    heading: str
    fact_ids: list[str]


class CombinedSummary(StrictModel):
    sections: list[CombinedSection]

