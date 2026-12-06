"""API tests with a mocked Gemini Interactions client. No local catalog exists any more:
every result must come from (mock) Google-Search-grounded agents."""

from __future__ import annotations

import json
import threading
import time
from types import SimpleNamespace
from typing import Any, Callable, List

import pytest
from fastapi.testclient import TestClient

from app.main import app, gemini_service

import app.auth as auth

client = TestClient(app)


def _scheme(name: str, **extra: Any) -> dict:
    base = {
        "id": name.lower().replace(" ", "-"),
        "name": name,
        "ministry_or_state": "Ministry of Test",
        "level": "Central",
        "category": "farmer",
        "summary": f"{name} summary",
        "benefits": ["Rs 6000 per year"],
        "eligibility_criteria": ["Farmer"],
        "required_documents": ["Aadhaar"],
        "application_steps": ["Apply online"],
        "official_url": "https://pmkisan.gov.in/",
        "deadline_status": "Open Year-Round",
    }
    base.update(extra)
    return base


def _interaction(schemes: List[dict], cites: List[tuple[str, str]], interp: str = "") -> Any:
    text = json.dumps({"schemes": schemes, "query_interpretation": interp})
    ann = [SimpleNamespace(type="url_citation", title=t, url=u) for t, u in cites]
    return SimpleNamespace(
        id="int_1",
        steps=[SimpleNamespace(type="model_output", content=[SimpleNamespace(type="text", text=text, annotations=ann)])],
    )


def _chat_interaction(text: str, cites=()) -> Any:
    ann = [SimpleNamespace(type="url_citation", title=t, url=u) for t, u in cites]
    return SimpleNamespace(
        id="chat_1",
        steps=[SimpleNamespace(type="model_output", content=[SimpleNamespace(type="text", text=text, annotations=ann)])],
    )


class _Interactions:
    def __init__(self, handler: Callable[[dict], Any]) -> None:
        self.handler = handler
        self.calls: List[dict] = []
        self.lock = threading.Lock()

    def create(self, **kwargs: Any) -> Any:
        with self.lock:
            self.calls.append(kwargs)
        return self.handler(kwargs)


class _Client:
    def __init__(self, handler: Callable[[dict], Any]) -> None:
        self.interactions = _Interactions(handler)


@pytest.fixture(autouse=True)
def _reset(monkeypatch: pytest.MonkeyPatch, tmp_path):
    monkeypatch.setattr(auth, "DB_PATH", tmp_path / "users.db")
    monkeypatch.setattr(auth, "DATABASE_URL", "")
    auth._fails.clear()
    client.cookies.clear()
    monkeypatch.setattr(gemini_service, "_injected_client", None)
    monkeypatch.setenv("GEMINI_API_KEY", "")
    yield


@pytest.fixture
def logged_in():
    r = client.post("/api/auth/signup", json={"name": "Asha", "email": "asha@example.com", "password": "secret123"})
    assert r.status_code == 200, r.text


def _inject(monkeypatch, handler) -> _Client:
    fake = _Client(handler)
    monkeypatch.setattr(gemini_service, "_injected_client", fake)
    return fake


def test_no_api_key_returns_503_and_never_local_data(logged_in):
    r = client.post("/api/search", json={"query": "farmer scheme"})
    assert r.status_code == 503
    assert "GEMINI_API_KEY" in r.json()["detail"]
    assert client.get("/api/health").json()["ai_enabled"] is False
    assert client.get("/api/schemes").status_code == 404  # local catalog endpoint is gone


def test_search_runs_agents_in_parallel_and_all_are_grounded(monkeypatch, logged_in):
    barrier = threading.Barrier(4, timeout=5)  # only passes if 4 calls are in flight simultaneously

    def handler(kw: dict) -> Any:
        barrier.wait()
        return _interaction([_scheme("PM Kisan")], [("PM Kisan", "https://pmkisan.gov.in/")])

    fake = _inject(monkeypatch, handler)
    t0 = time.time()
    r = client.post("/api/search", json={"query": "farmer", "category": "farmer", "state": "Punjab"})
    assert r.status_code == 200, r.text
    body = r.json()
    assert len(fake.interactions.calls) == 4
    assert all(c["tools"] == [{"type": "google_search"}] for c in fake.interactions.calls)
    assert body["agents_total"] == 4 and body["agents_succeeded"] == 4
    assert body["mode"] == "gemini_live"
    assert [s["name"] for s in body["schemes"]] == ["PM Kisan"]  # 4 duplicates merged
    assert body["sources"] == [{"title": "PM Kisan", "url": "https://pmkisan.gov.in/"}]
    assert time.time() - t0 < 5


def test_merge_ranks_by_agent_agreement_and_survives_partial_failure(monkeypatch, logged_in):
    seq = {"n": 0}
    lock = threading.Lock()

    def handler(kw: dict) -> Any:
        with lock:
            seq["n"] += 1
            n = seq["n"]
        if n == 1:
            raise RuntimeError("boom")
        if "Central" in kw["input"] or "Central" in kw["system_instruction"]:
            pass
        return _interaction(
            [_scheme("Common Scheme"), _scheme(f"Unique {n}")],
            [("src", f"https://example.gov.in/{n}")],
        )

    _inject(monkeypatch, handler)
    body = client.post("/api/search", json={"query": "x"}).json()
    assert body["agents_succeeded"] == 3 and body["agents_total"] == 4
    assert body["schemes"][0]["name"] == "Common Scheme"
    assert len(body["agent_notes"]) == 1
    ids = [s["id"] for s in body["schemes"]]
    assert len(ids) == len(set(ids))


def test_agent_without_web_citations_is_discarded(monkeypatch, logged_in):
    _inject(monkeypatch, lambda kw: _interaction([_scheme("Memory Scheme")], []))
    r = client.post("/api/search", json={"query": "x"})
    assert r.status_code == 502
    assert "all 4 search agents" in r.json()["detail"]


def test_quota_error_is_reported_not_papered_over(monkeypatch, logged_in):
    def handler(kw):
        raise RuntimeError("429 RESOURCE_EXHAUSTED quota")

    _inject(monkeypatch, handler)
    r = client.post("/api/search", json={"query": "x"})
    assert r.status_code == 503
    assert "quota" in r.json()["detail"].lower()


def test_match_uses_profile_and_parallel_agents(monkeypatch, logged_in):
    fake = _inject(
        monkeypatch,
        lambda kw: _interaction(
            [_scheme("Post Matric", why_you_qualify="Income below limit", match_confidence="High")],
            [("NSP", "https://scholarships.gov.in/")],
        ),
    )
    r = client.post(
        "/api/match",
        json={"category": "student", "state": "Gujarat", "age": 20, "annual_income_inr": 100000, "language": "hi"},
    )
    assert r.status_code == 200, r.text
    assert len(fake.interactions.calls) == 4
    assert all("Gujarat" in c["input"] for c in fake.interactions.calls)
    assert all("Hindi" in c["system_instruction"] for c in fake.interactions.calls)
    assert r.json()["schemes"][0]["why_you_qualify"] == "Income below limit"


def test_chat_is_grounded_and_forwards_interaction_id(monkeypatch, logged_in):
    fake = _inject(monkeypatch, lambda kw: _chat_interaction("Answer", [("Portal", "https://pmkisan.gov.in/")]))
    r = client.post(
        "/api/chat",
        json={"message": "Who can apply?", "previous_interaction_id": "prev_9", "scheme_context": {"name": "PM Kisan"}},
    )
    assert r.status_code == 200
    body = r.json()
    assert body["reply"] == "Answer" and body["interaction_id"] == "chat_1"
    call = fake.interactions.calls[0]
    assert call["previous_interaction_id"] == "prev_9"
    assert call["tools"] == [{"type": "google_search"}]
    assert "PM Kisan" in call["input"]


def test_chat_error_surfaces_instead_of_canned_text(monkeypatch, logged_in):
    def handler(kw):
        raise RuntimeError("403 permission denied")

    _inject(monkeypatch, handler)
    r = client.post("/api/chat", json={"message": "hi"})
    assert r.status_code == 503


def test_api_requires_login_and_auth_flow(monkeypatch):
    _inject(monkeypatch, lambda kw: _interaction([_scheme("X")], [("s", "https://a.gov.in")]))
    assert client.post("/api/search", json={"query": "x"}).status_code == 401
    assert client.get("/api/auth/me").status_code == 401

    assert client.post("/api/auth/signup", json={"name": "A", "email": "bad", "password": "secret123"}).status_code == 422
    assert client.post("/api/auth/signup", json={"name": "Asha", "email": "a@b.co", "password": "short"}).status_code == 422
    assert client.post("/api/auth/signup", json={"name": "Asha", "email": "a@b.co", "password": "secret123"}).status_code == 200
    assert client.get("/api/auth/me").json()["email"] == "a@b.co"
    assert client.post("/api/search", json={"query": "x"}).status_code == 200

    client.post("/api/auth/logout")
    assert client.get("/api/auth/me").status_code == 401

    assert client.post("/api/auth/signup", json={"name": "Asha", "email": "A@B.co", "password": "secret123"}).status_code == 409
    assert client.post("/api/auth/login", json={"email": "a@b.co", "password": "wrongpass1"}).status_code == 401
    assert client.post("/api/auth/login", json={"email": "a@b.co", "password": "secret123"}).status_code == 200
    assert client.get("/api/auth/me").status_code == 200


def test_login_rate_limit():
    client.post("/api/auth/signup", json={"name": "Asha", "email": "r@b.co", "password": "secret123"})
    client.post("/api/auth/logout")
    for _ in range(5):
        assert client.post("/api/auth/login", json={"email": "r@b.co", "password": "nope-nope"}).status_code == 401
    assert client.post("/api/auth/login", json={"email": "r@b.co", "password": "secret123"}).status_code == 429
