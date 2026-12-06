"""Pydantic v2 request and response schemas for YojanaAI."""

from __future__ import annotations

from typing import List, Literal, Optional
from pydantic import BaseModel, Field

CategoryType = Literal[
    "student",
    "farmer",
    "business",
    "women",
    "senior_citizen",
    "healthcare",
    "housing",
    "employment",
    "all",
]


class UserProfile(BaseModel):
    """Citizen profile submitted by the 4-step Eligibility Matcher."""

    category: CategoryType = "all"
    state: str = Field(default="All India", description="Indian State or UT")
    age: Optional[int] = Field(default=None, ge=0, le=120)
    gender: Optional[Literal["male", "female", "other", "any"]] = "any"
    residence: Optional[Literal["urban", "rural", "any"]] = "any"
    social_category: Optional[
        Literal["General", "OBC", "SC", "ST", "EWS", "Minority", "any"]
    ] = "any"
    annual_income_inr: Optional[int] = Field(default=None, ge=0)
    occupation_detail: Optional[str] = Field(
        default=None,
        description="e.g., B.Tech 2nd year, small farmer with 2 acres, MSME textile unit",
    )
    language: str = Field(
        default="en",
        description="ISO code: en, hi, mr, ta, te, bn, gu, kn",
    )


class SchemeItem(BaseModel):
    """Structured representation of a government scheme card and details."""

    id: str = Field(description="Slug identifier")
    name: str = Field(description="Official scheme name")
    ministry_or_state: str = Field(description="Central Ministry or State Govt department")
    level: Literal["Central", "State", "Joint"]
    category: str = Field(description="Primary category e.g. student, farmer, business")
    summary: str = Field(description="Clear 2-sentence benefit overview")
    benefits: List[str] = Field(description="Key monetary or non-monetary benefits")
    eligibility_criteria: List[str] = Field(description="Bullet-point eligibility rules")
    why_you_qualify: Optional[str] = Field(
        default=None, description="Personalized match explanation"
    )
    match_confidence: Literal["High", "Medium", "Check Criteria"] = "Check Criteria"
    required_documents: List[str] = Field(description="Documents needed to apply")
    application_steps: List[str] = Field(description="Step-by-step application instructions")
    official_url: str = Field(description="Official government portal URL")
    deadline_status: str = Field(
        description="e.g., Open Year-Round, Deadline: 31 Dec 2026, Check Portal"
    )
    is_urgent_deadline: bool = False


class SourceCitation(BaseModel):
    """Verified web citation returned by Gemini Google Search grounding."""

    title: str
    url: str


class SchemeSearchRequest(BaseModel):
    """Payload for natural-language scheme search."""

    query: str = ""
    category: CategoryType = "all"
    state: str = "All India"
    language: str = "en"


class SchemeSearchResponse(BaseModel):
    """Search or match response returned to the client (always from live web search)."""

    schemes: List[SchemeItem]
    query_interpretation: str
    sources: List[SourceCitation] = Field(default_factory=list)
    mode: Literal["gemini_live"] = "gemini_live"
    agents_total: int = 0
    agents_succeeded: int = 0
    agent_notes: List[str] = Field(default_factory=list)


class ChatRequest(BaseModel):
    """Payload for multi-turn Gemini AI assistant chat."""

    message: str
    previous_interaction_id: Optional[str] = None
    scheme_context: Optional[dict] = None
    language: str = "en"


class ChatResponse(BaseModel):
    """Response from Gemini AI assistant chat."""

    reply: str
    interaction_id: Optional[str] = None
    sources: List[SourceCitation] = Field(default_factory=list)
    mode: Literal["gemini_live"] = "gemini_live"
