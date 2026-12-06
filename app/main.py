"""FastAPI application entrypoint and REST API routes for YojanaAI (live web search only)."""

from __future__ import annotations

import logging

from fastapi import Depends, FastAPI
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from app.auth import current_user, router as auth_router
from app.config import settings
from app.schemas import (
    ChatRequest,
    ChatResponse,
    SchemeSearchRequest,
    SchemeSearchResponse,
    UserProfile,
)
from app.services.gemini_service import LiveSearchError, gemini_service

logger = logging.getLogger(__name__)

app = FastAPI(
    title="YojanaAI — Indian Government Scheme Finder",
    description=(
        "Discovers Central and State government schemes by searching the live web "
        "with parallel Gemini + Google Search agents. No local scheme data is used."
    ),
    version="2.0.0",
)

app.include_router(auth_router)

app.mount(
    "/static",
    StaticFiles(directory=str(settings.static_dir), check_dir=False),
    name="static",
)


@app.exception_handler(LiveSearchError)
async def live_search_error_handler(_request, exc: LiveSearchError):
    """Report live-search failures honestly instead of substituting stored data."""
    return JSONResponse(status_code=exc.status_code, content={"detail": exc.message})


@app.get("/")
def serve_index():
    """Serve the single-page web application."""
    index_file = settings.static_dir / "index.html"
    if index_file.exists():
        return FileResponse(index_file)
    return JSONResponse(status_code=404, content={"detail": "Frontend static/index.html not found."})


@app.get("/login")
def serve_login():
    return FileResponse(settings.static_dir / "login.html")


@app.get("/signup")
def serve_signup():
    return FileResponse(settings.static_dir / "signup.html")


@app.get("/api/health")
def health_check():
    """Return service status and whether a Gemini API key is configured."""
    return {
        "status": "ok",
        "ai_enabled": gemini_service.is_available(),
        "model": settings.gemini_model,
        "parallel_agents": settings.parallel_agents,
    }


@app.post("/api/search", response_model=SchemeSearchResponse)
def search_schemes(payload: SchemeSearchRequest, _user: dict = Depends(current_user)):
    """Search schemes on the live web using parallel Gemini + Google Search agents."""
    return gemini_service.search_schemes_live(
        query=payload.query,
        category=payload.category,
        state=payload.state,
        language=payload.language,
    )


@app.post("/api/match", response_model=SchemeSearchResponse)
def match_eligibility(profile: UserProfile, _user: dict = Depends(current_user)):
    """Match a citizen's profile to schemes found live on the web (parallel agents)."""
    return gemini_service.match_eligibility_live(profile)


@app.post("/api/chat", response_model=ChatResponse)
def chat_schemes(payload: ChatRequest, _user: dict = Depends(current_user)):
    """Multi-turn assistant; every answer is grounded with live Google Search."""
    return gemini_service.chat_about_schemes(
        message=payload.message,
        previous_interaction_id=payload.previous_interaction_id,
        scheme_context=payload.scheme_context,
        language=payload.language,
    )
