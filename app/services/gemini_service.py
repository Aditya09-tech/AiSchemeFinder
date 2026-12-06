"""Live-web Gemini service: parallel Google-Search-grounded agents for scheme search, matching, chat.

No local catalog is used. Every scheme returned comes from a Gemini call grounded with Google Search;
an agent whose answer carries no web citations is discarded.
"""

from __future__ import annotations

import json
import logging
import os
import re
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date
from typing import Any, Callable, Dict, List, Optional, Tuple

from pydantic import BaseModel, Field, ValidationError

from app.config import settings
from app.schemas import (
    ChatResponse,
    SchemeItem,
    SchemeSearchResponse,
    SourceCitation,
    UserProfile,
)

try:
    from google import genai
    from google.genai import types as genai_types
except ImportError:  # pragma: no cover - allows graceful import if SDK not installed yet
    genai = None  # type: ignore[assignment]
    genai_types = None  # type: ignore[assignment]

logger = logging.getLogger(__name__)

DEFAULT_GEMINI_MODEL = "gemini-4-hydrogen"
_DEPRECATED_MODEL_PREFIXES = ("gemini-1.0", "gemini-1.5", "gemini-2.0", "gemini-2.5")

LANGUAGE_NAMES: Dict[str, str] = {
    "en": "English",
    "hi": "Hindi",
    "mr": "Marathi",
    "ta": "Tamil",
    "te": "Telugu",
    "bn": "Bengali",
    "gu": "Gujarati",
    "kn": "Kannada",
}

_PLACEHOLDER_KEYS = {
    "",
    "your_gemini_api_key_here",
    "your_api_key_here",
    "your_key_here",
    "changeme",
    "placeholder",
    "replace_me",
    "none",
    "null",
}


class _GeminiSchemePayload(BaseModel):
    """Structured JSON schema returned by Gemini for scheme discovery and matching."""

    schemes: List[SchemeItem] = Field(default_factory=list)
    query_interpretation: str = ""


def _field(obj: Any, name: str, default: Any = None) -> Any:
    """Safely read an attribute or mapping key from an SDK object or dict."""
    if obj is None:
        return default
    if isinstance(obj, dict):
        return obj.get(name, default)
    return getattr(obj, name, default)


def _is_placeholder_key(api_key: str) -> bool:
    """Return True if the API key is empty or a template placeholder."""
    cleaned = api_key.strip()
    lower = cleaned.lower()
    if lower in _PLACEHOLDER_KEYS:
        return True
    if lower.startswith("your_") or (lower.startswith("<") and lower.endswith(">")):
        return True
    return False


def _language_name(code: Optional[str]) -> str:
    """Map an ISO language code to its full language name."""
    norm = (code or "en").strip().lower()
    return LANGUAGE_NAMES.get(norm, "English")


def _strip_json_fences(raw_text: str) -> str:
    """Remove optional markdown code fences surrounding JSON text."""
    text = raw_text.strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*", "", text, flags=re.IGNORECASE)
        text = re.sub(r"\s*```$", "", text)
    return text.strip()


def _slugify(value: str) -> str:
    """Generate a lowercase kebab-case slug identifier."""
    slug = re.sub(r"[^a-z0-9]+", "-", value.lower()).strip("-")
    return slug or "scheme-item"


def _normalize_level(value: Any) -> str:
    """Normalize scheme level to one of Central, State, Joint."""
    norm = str(value or "").strip().lower()
    if norm == "state":
        return "State"
    if norm == "joint":
        return "Joint"
    return "Central"


def _normalize_confidence(value: Any) -> str:
    """Normalize match confidence to High, Medium, or Check Criteria."""
    norm = str(value or "").strip().lower()
    if norm == "high":
        return "High"
    if norm == "medium":
        return "Medium"
    return "Check Criteria"


def _as_str_list(value: Any) -> List[str]:
    """Coerce a field into a clean list of non-empty strings."""
    if isinstance(value, list):
        return [str(item).strip() for item in value if str(item).strip()]
    if isinstance(value, str) and value.strip():
        return [value.strip()]
    return []


def _is_grounding_quota_or_permission_error(exc: Exception) -> bool:
    """Return True if an exception looks like an upstream 429/quota/permission failure."""
    status_code = getattr(exc, "status_code", None) or getattr(exc, "code", None)
    if status_code is None:
        response = getattr(exc, "response", None)
        status_code = getattr(response, "status_code", None)
    if status_code in (403, 429):
        return True

    msg = str(exc).lower()
    quota_tokens = (
        "429",
        "too_many_requests",
        "too many requests",
        "resource_exhausted",
        "exceeded your current quota",
        "quota",
        "billing",
        "permission_denied",
        "permission denied",
        "403",
    )
    return any(token in msg for token in quota_tokens)



class LiveSearchError(Exception):
    """Raised when live web-grounded search cannot be completed. Carries an HTTP status for the API."""

    def __init__(self, message: str, status_code: int = 502) -> None:
        super().__init__(message)
        self.message = message
        self.status_code = status_code


def _friendly_error(exc: Exception) -> str:
    """Turn an upstream SDK/API exception into a short, user-facing reason."""
    msg = str(exc)
    low = msg.lower()
    if _is_grounding_quota_or_permission_error(exc):
        if "permission" in low or "403" in low or "api key" in low:
            return "Gemini rejected the request (permission denied / invalid API key or Google Search not enabled for this key)."
        return "Gemini API quota exhausted or rate-limited (Google Search grounding needs available quota)."
    if "timeout" in low or "timed out" in low or "deadline" in low:
        return "Gemini request timed out."
    return f"{type(exc).__name__}: {msg[:200]}"


def _norm_key(value: str) -> str:
    return re.sub(r"[^a-z0-9]+", "", (value or "").lower())


def _richness(item: SchemeItem) -> int:
    """Score how complete a scheme record is, used to pick the best of duplicate records."""
    return (
        len(item.benefits)
        + len(item.eligibility_criteria)
        + len(item.required_documents)
        + len(item.application_steps)
        + (3 if item.why_you_qualify else 0)
        + (2 if item.official_url else 0)
    )


class AgentSpec(BaseModel):
    """One parallel search agent: a name, its focus instruction and its user prompt."""

    name: str
    focus: str
    prompt: str


class AgentResult(BaseModel):
    name: str
    schemes: List[SchemeItem] = Field(default_factory=list)
    citations: List[SourceCitation] = Field(default_factory=list)
    interpretation: str = ""


class GeminiSchemeService:
    """Gemini Interactions API client that ONLY answers from live Google Search grounding."""

    def __init__(self, client: Optional[Any] = None, model: Optional[str] = None) -> None:
        self._injected_client = client
        self._model = model
        self._cached_client: Optional[Any] = None
        self._cached_api_key: Optional[str] = None

    # ------------------------------------------------------------------ config
    def _resolve_api_key(self) -> str:
        env_key = os.getenv("GEMINI_API_KEY")
        if env_key is not None:
            return env_key.strip()
        return (settings.gemini_api_key or "").strip()

    def _resolve_model(self) -> str:
        candidate = (self._model or settings.gemini_model or DEFAULT_GEMINI_MODEL).strip()
        if not candidate:
            return DEFAULT_GEMINI_MODEL
        if candidate.lower().startswith(_DEPRECATED_MODEL_PREFIXES):
            logger.warning("Model '%s' is deprecated; using '%s'.", candidate, DEFAULT_GEMINI_MODEL)
            return DEFAULT_GEMINI_MODEL
        return candidate

    def is_available(self) -> bool:
        if self._injected_client is not None:
            return True
        return not _is_placeholder_key(self._resolve_api_key())

    def _get_client(self) -> Any:
        if self._injected_client is not None:
            return self._injected_client
        api_key = self._resolve_api_key()
        if _is_placeholder_key(api_key):
            raise LiveSearchError(
                "GEMINI_API_KEY is not configured. Add your key to the .env file and restart the server.",
                status_code=503,
            )
        if genai is None:
            raise LiveSearchError("The google-genai package is not installed.", status_code=503)

        if self._cached_client is None or self._cached_api_key != api_key:
            client = None
            if (
                genai_types is not None
                and hasattr(genai_types, "HttpOptions")
                and hasattr(genai_types, "HttpRetryOptions")
            ):
                try:
                    client = genai.Client(
                        api_key=api_key,
                        http_options=genai_types.HttpOptions(
                            timeout=settings.request_timeout_ms,
                            retry_options=genai_types.HttpRetryOptions(
                                attempts=2,
                                initial_delay=0.5,
                                max_delay=1.5,
                                http_status_codes=[408, 500, 502, 503, 504],
                            ),
                        ),
                    )
                except TypeError:
                    client = None
            self._cached_client = client or genai.Client(api_key=api_key)
            self._cached_api_key = api_key
        return self._cached_client

    # --------------------------------------------------------------- extraction
    @staticmethod
    def extract_text_and_citations(interaction: Any) -> Tuple[str, List[SourceCitation]]:
        """Extract model output text and deduplicated url_citation sources from an interaction."""
        text_parts: List[str] = []
        citations: List[SourceCitation] = []
        seen_urls: set[str] = set()

        def _collect_annotations(block: Any) -> None:
            for annotation in _field(block, "annotations") or []:
                if _field(annotation, "type") == "url_citation":
                    url = str(_field(annotation, "url") or "").strip()
                    title = str(_field(annotation, "title") or "").strip()
                    if url and url not in seen_urls:
                        seen_urls.add(url)
                        citations.append(SourceCitation(title=title or url, url=url))

        for step in _field(interaction, "steps") or []:
            if _field(step, "type") == "model_output":
                for block in _field(step, "content") or []:
                    if _field(block, "type") == "text":
                        block_text = _field(block, "text")
                        if isinstance(block_text, str) and block_text:
                            text_parts.append(block_text)
                    _collect_annotations(block)

        if not text_parts:
            for block in _field(interaction, "outputs") or []:
                if _field(block, "type") == "text":
                    block_text = _field(block, "text")
                    if isinstance(block_text, str) and block_text:
                        text_parts.append(block_text)
                _collect_annotations(block)

        if not text_parts:
            fallback_text = _field(interaction, "output_text")
            if isinstance(fallback_text, str) and fallback_text.strip():
                text_parts.append(fallback_text)

        return "\n".join(text_parts).strip(), citations

    @staticmethod
    def _parse_scheme_payload(raw_text: str) -> _GeminiSchemePayload:
        """Parse and validate structured JSON output into _GeminiSchemePayload."""
        cleaned = _strip_json_fences(raw_text)
        if not cleaned:
            raise ValueError("Empty response text from Gemini Interactions API.")

        try:
            return _GeminiSchemePayload.model_validate_json(cleaned)
        except ValidationError:
            parsed = json.loads(cleaned)
            if not isinstance(parsed, dict) or not isinstance(parsed.get("schemes"), list):
                raise ValueError("Structured output JSON did not contain a 'schemes' list.")

            valid_schemes: List[SchemeItem] = []
            for entry in parsed["schemes"]:
                if not isinstance(entry, dict):
                    continue
                name = str(entry.get("name") or "").strip()
                if not name:
                    continue
                normalized = {
                    "id": str(entry.get("id") or "").strip() or _slugify(name),
                    "name": name,
                    "ministry_or_state": str(
                        entry.get("ministry_or_state") or "Government of India"
                    ).strip(),
                    "level": _normalize_level(entry.get("level")),
                    "category": str(entry.get("category") or "all").strip().lower(),
                    "summary": str(entry.get("summary") or "").strip() or name,
                    "benefits": _as_str_list(entry.get("benefits")),
                    "eligibility_criteria": _as_str_list(entry.get("eligibility_criteria")),
                    "why_you_qualify": (
                        str(entry["why_you_qualify"]).strip()
                        if entry.get("why_you_qualify") is not None
                        else None
                    ),
                    "match_confidence": _normalize_confidence(entry.get("match_confidence")),
                    "required_documents": _as_str_list(entry.get("required_documents")),
                    "application_steps": _as_str_list(entry.get("application_steps")),
                    "official_url": str(
                        entry.get("official_url") or "https://www.myscheme.gov.in/"
                    ).strip(),
                    "deadline_status": str(
                        entry.get("deadline_status") or "Check Portal"
                    ).strip(),
                    "is_urgent_deadline": bool(entry.get("is_urgent_deadline", False)),
                }
                try:
                    valid_schemes.append(SchemeItem.model_validate(normalized))
                except ValidationError:
                    continue

            if not valid_schemes and parsed["schemes"]:
                raise ValueError("No valid SchemeItem entries could be parsed from Gemini output.")

            return _GeminiSchemePayload(
                schemes=valid_schemes,
                query_interpretation=str(parsed.get("query_interpretation") or "").strip(),
            )

    @staticmethod
    def _localization_rule(language_code: str) -> str:
        """Build prompt instructions for localizing text fields into target language."""
        lang_name = _language_name(language_code)
        if (language_code or "en").strip().lower() == "en":
            return "Write all natural-language text fields in clear English."
        return (
            f"Localize ALL natural-language text fields (query_interpretation, name, "
            f"ministry_or_state, summary, benefits, eligibility_criteria, why_you_qualify, "
            f"required_documents, application_steps, deadline_status) into {lang_name}. "
            f"Keep JSON property names, scheme `id` slugs (lowercase ASCII kebab-case), "
            f"`category` slug, `level` ('Central'|'State'|'Joint'), `match_confidence` "
            f"('High'|'Medium'|'Check Criteria'), `official_url`, and boolean `is_urgent_deadline` exact."
        )

    # ------------------------------------------------------------ grounded call
    def _grounded_call(self, create_kwargs: Dict[str, Any]) -> Any:
        """Run one interactions.create call with Google Search grounding. No ungrounded fallback."""
        client = self._get_client()
        return client.interactions.create(**{**create_kwargs, "tools": [{"type": "google_search"}]})

    def _system_instruction(self, focus: str, language: str) -> str:
        return (
            "You are YojanaAI, a live research agent for Indian Central and State government schemes. "
            f"Today's date is {date.today().isoformat()}. "
            "You MUST use Google Search for every answer and report only what you find on the web now; "
            "do not answer from memory. Prefer official sources (.gov.in, .nic.in, myscheme.gov.in, "
            "india.gov.in, pib.gov.in, ministry and state portals). Only include schemes that are "
            "currently active, and put the official portal you actually found in `official_url`. "
            "Never invent schemes, amounts, deadlines or URLs; if a detail is not on the page write "
            "'Check Portal' / leave the list short. "
            f"YOUR FOCUS: {focus} "
            + self._localization_rule(language)
        )

    def _run_agent(self, spec: AgentSpec, language: str) -> AgentResult:
        """Execute one grounded search agent and return validated schemes with citations."""
        interaction = self._grounded_call(
            {
                "model": self._resolve_model(),
                "system_instruction": self._system_instruction(spec.focus, language),
                "input": spec.prompt,
                "generation_config": {"thinking_level": "low"},
                "response_format": {
                    "type": "text",
                    "mime_type": "application/json",
                    "schema": _GeminiSchemePayload.model_json_schema(),
                },
            }
        )
        raw_text, citations = self.extract_text_and_citations(interaction)
        if not citations:
            raise ValueError("answer had no Google Search citations, so it was discarded")
        payload = self._parse_scheme_payload(raw_text)
        return AgentResult(
            name=spec.name,
            schemes=payload.schemes,
            citations=citations,
            interpretation=payload.query_interpretation.strip(),
        )

    def _run_parallel(
        self, specs: List[AgentSpec], language: str, max_results: int
    ) -> SchemeSearchResponse:
        """Run all agents concurrently, merge + dedupe their schemes and citations."""
        if not specs:
            raise LiveSearchError("No search agents configured.", status_code=500)
        self._get_client()  # fail fast (clear 503) when no key is configured

        results: List[Tuple[int, AgentResult]] = []
        notes: List[str] = []
        workers = max(1, min(len(specs), settings.parallel_agents))
        with ThreadPoolExecutor(max_workers=workers, thread_name_prefix="agent") as pool:
            futures = {pool.submit(self._run_agent, spec, language): (i, spec) for i, spec in enumerate(specs)}
            for fut in as_completed(futures):
                idx, spec = futures[fut]
                try:
                    results.append((idx, fut.result()))
                except Exception as exc:  # one agent failing must not kill the others
                    reason = _friendly_error(exc) if not isinstance(exc, ValueError) else str(exc)
                    logger.warning("Agent '%s' failed: %s", spec.name, exc)
                    notes.append(f"{spec.name}: {reason}")

        if not results:
            first = notes[0] if notes else "unknown error"
            raise LiveSearchError(
                f"Live web search failed - all {len(specs)} search agents errored. {first}",
                status_code=503 if "quota" in first.lower() or "permission" in first.lower() else 502,
            )
        results.sort(key=lambda pair: pair[0])
        return self._merge(
            [r for _, r in results], total=len(specs), notes=notes, max_results=max_results
        )

    @staticmethod
    def _merge(
        results: List[AgentResult], total: int, notes: List[str], max_results: int
    ) -> SchemeSearchResponse:
        """Dedupe schemes across agents (agreement between agents ranks higher) and union citations."""
        merged: Dict[str, SchemeItem] = {}
        votes: Dict[str, int] = {}
        order: Dict[str, int] = {}
        for result in results:
            seen_here: set[str] = set()
            for scheme in result.schemes:
                key = _norm_key(scheme.name) or _norm_key(scheme.id)
                if not key or key in seen_here:
                    continue
                seen_here.add(key)
                votes[key] = votes.get(key, 0) + 1
                order.setdefault(key, len(order))
                if key not in merged or _richness(scheme) > _richness(merged[key]):
                    merged[key] = scheme

        ranked = sorted(merged, key=lambda k: (-votes[k], order[k]))[:max_results]
        schemes: List[SchemeItem] = []
        used_ids: set[str] = set()
        for key in ranked:
            item = merged[key]
            base = item.id or _slugify(item.name)
            unique = base
            n = 2
            while unique in used_ids:
                unique = f"{base}-{n}"
                n += 1
            used_ids.add(unique)
            schemes.append(item.model_copy(update={"id": unique}))

        sources: List[SourceCitation] = []
        seen_urls: set[str] = set()
        for result in results:
            for c in result.citations:
                if c.url not in seen_urls:
                    seen_urls.add(c.url)
                    sources.append(c)

        interpretation = next((r.interpretation for r in results if r.interpretation), "")
        return SchemeSearchResponse(
            schemes=schemes,
            query_interpretation=interpretation,
            sources=sources[:24],
            mode="gemini_live",
            agents_total=total,
            agents_succeeded=len(results),
            agent_notes=notes,
        )

    # ------------------------------------------------------------------ search
    def search_schemes_live(
        self,
        query: str,
        category: str = "all",
        state: str = "All India",
        language: str = "en",
    ) -> SchemeSearchResponse:
        """Search live: parallel Google-Search agents, each from a different angle."""
        lang_name = _language_name(language)
        q = query.strip() or "most important and popular welfare schemes"
        scope = f"Category: {category}. State/UT: {state}. Response language: {lang_name} ({language})."
        ask = f"User query: {q}\n{scope}\n"
        state_is_all = state.strip().lower() in ("", "all india", "all")

        specs = [
            AgentSpec(
                name="central-ministries",
                focus="Search ministry and department portals for CENTRAL government schemes matching the query.",
                prompt=ask + "Find 3-4 currently active Central Government schemes. Output JSON.",
            ),
            AgentSpec(
                name="state-schemes",
                focus=(
                    f"Search {state} state government department portals for STATE schemes matching the query."
                    if not state_is_all
                    else "Search several large states' official portals for notable STATE schemes matching the query."
                ),
                prompt=ask
                + (
                    f"Find 3-4 currently active schemes run by the {state} government (or jointly with the Centre)."
                    if not state_is_all
                    else "Find 3-4 currently active state-level schemes from different states."
                )
                + " Output JSON.",
            ),
            AgentSpec(
                name="myscheme-portal",
                focus="Use myscheme.gov.in, india.gov.in and national scheme directories to find matching schemes and confirm their official application links.",
                prompt=ask + "Find 3-4 matching schemes listed on national scheme directories. Output JSON.",
            ),
            AgentSpec(
                name="open-and-new",
                focus="Look for schemes with applications OPEN NOW, newly launched or recently extended schemes, and nearest deadlines (PIB, official notifications, news from official sources).",
                prompt=ask
                + "Find 3-4 matching schemes that are newly launched, recently updated, or have an open application window; fill `deadline_status` precisely and set `is_urgent_deadline` for deadlines within 30 days. Output JSON.",
            ),
        ][: max(1, settings.parallel_agents)]

        response = self._run_parallel(specs, language, max_results=12)
        if not response.query_interpretation:
            response.query_interpretation = f"Live web results for '{q}' ({state})"
        return response

    def match_eligibility_live(self, profile: UserProfile) -> SchemeSearchResponse:
        """Match a citizen profile with parallel live-search agents (no local candidates)."""
        lang_name = _language_name(profile.language)
        facts = json.dumps(profile.model_dump(), ensure_ascii=False, indent=2)
        base = (
            f"Citizen profile:\n{facts}\n"
            f"Respond in {lang_name} ({profile.language}). For EVERY scheme write a personalised "
            "`why_you_qualify` that cites the profile facts, and set `match_confidence` "
            "('High' only if every stated criterion is met, 'Medium' if some criteria are unknown, "
            "else 'Check Criteria'). Drop schemes the citizen clearly does not qualify for. Output JSON.\n"
        )
        state = profile.state
        specs = [
            AgentSpec(
                name="central-eligibility",
                focus="Find CENTRAL schemes whose published eligibility rules this citizen meets.",
                prompt=base + "Find 3-4 Central schemes.",
            ),
            AgentSpec(
                name="state-eligibility",
                focus=f"Find schemes of the {state} state government (and Centre-state joint schemes) whose rules this citizen meets.",
                prompt=base + f"Find 3-4 schemes specific to {state}.",
            ),
            AgentSpec(
                name="occupation-category",
                focus="Focus on the citizen's category and occupation details (education, farming, business, health, housing, employment) and find the most relevant benefit schemes, subsidies, loans and scholarships.",
                prompt=base + "Find 3-4 schemes that fit the occupation/category detail most closely.",
            ),
            AgentSpec(
                name="social-income-age",
                focus="Focus on income limits, social category (SC/ST/OBC/EWS/Minority), gender, age and rural/urban residence-based schemes this citizen qualifies for.",
                prompt=base + "Find 3-4 schemes targeted by income, social category, gender or age.",
            ),
        ][: max(1, settings.parallel_agents)]

        response = self._run_parallel(specs, profile.language, max_results=10)
        if not response.query_interpretation:
            response.query_interpretation = (
                f"Matched {len(response.schemes)} live-verified scheme(s) for your profile in {state}."
            )
        return response

    # -------------------------------------------------------------------- chat
    def chat_about_schemes(
        self,
        message: str,
        previous_interaction_id: Optional[str] = None,
        scheme_context: Optional[dict] = None,
        language: str = "en",
    ) -> ChatResponse:
        """Multi-turn Q&A, grounded with live Google Search on every turn."""
        lang_name = _language_name(language)
        system_instruction = (
            "You are YojanaAI Assistant, a guide to Indian Central and State government schemes. "
            f"Today's date is {date.today().isoformat()}. Always use Google Search on official "
            ".gov.in / .nic.in portals before answering; never answer from memory and never invent "
            "portals, amounts or URLs. Be concise and use bullet points where helpful. "
            f"Respond in {lang_name} ({language})."
        )
        prompt_parts: List[str] = []
        if scheme_context:
            keys = (
                "id", "name", "ministry_or_state", "level", "category", "summary", "benefits",
                "eligibility_criteria", "required_documents", "application_steps",
                "official_url", "deadline_status",
            )
            compact = {k: scheme_context[k] for k in keys if scheme_context.get(k) is not None}
            if compact:
                prompt_parts.append(
                    "Active scheme (user clicked 'Ask AI about this scheme'); re-verify it on the web:\n"
                    + json.dumps(compact, ensure_ascii=False, indent=2)
                )
        prompt_parts.append(f"User question: {message.strip()}")

        create_kwargs: Dict[str, Any] = {
            "model": self._resolve_model(),
            "system_instruction": system_instruction,
            "input": "\n\n".join(prompt_parts),
            "generation_config": {"thinking_level": "low"},
        }
        if previous_interaction_id:
            create_kwargs["previous_interaction_id"] = previous_interaction_id

        self._get_client()
        try:
            interaction = self._grounded_call(create_kwargs)
        except LiveSearchError:
            raise
        except Exception as exc:
            status = 503 if _is_grounding_quota_or_permission_error(exc) else 502
            raise LiveSearchError(f"Live web search failed. {_friendly_error(exc)}", status) from exc

        reply_text, citations = self.extract_text_and_citations(interaction)
        if not reply_text:
            raise LiveSearchError("Gemini returned an empty reply.")
        interaction_id = _field(interaction, "id")
        return ChatResponse(
            reply=reply_text,
            interaction_id=str(interaction_id) if interaction_id else None,
            sources=citations,
            mode="gemini_live",
        )


gemini_service = GeminiSchemeService()
