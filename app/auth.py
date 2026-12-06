"""Email + password accounts with server-side sessions (SQLite, scrypt password hashing)."""

from __future__ import annotations

import hashlib
import hmac
import os
import re
import secrets
import threading
import time
from pathlib import Path
from typing import Dict, List, Optional

from fastapi import APIRouter, Cookie, Depends, HTTPException, Response
from pydantic import BaseModel
from sqlalchemy import create_engine, text
from sqlalchemy.engine import Engine
from sqlalchemy.exc import IntegrityError

from app.config import BASE_DIR

DATABASE_URL = os.getenv("DATABASE_URL", "").strip()
DB_PATH = Path(os.getenv("AUTH_DB_PATH", str(BASE_DIR / "data" / "users.db")))
COOKIE = "yojana_session"
SESSION_SECONDS = 14 * 24 * 3600
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
_lock = threading.Lock()
_fails: Dict[str, List[float]] = {}
_engines: Dict[str, Engine] = {}

router = APIRouter(prefix="/api/auth", tags=["auth"])


def _url() -> str:
    """SQLAlchemy URL: DATABASE_URL (Postgres/MySQL/...) or a local SQLite file."""
    if not DATABASE_URL:
        DB_PATH.parent.mkdir(parents=True, exist_ok=True)
        return f"sqlite:///{DB_PATH}"
    url = DATABASE_URL
    if url.startswith("postgres://"):
        url = "postgresql://" + url[len("postgres://"):]
    if url.startswith("postgresql://"):
        url = "postgresql+psycopg://" + url[len("postgresql://"):]
    elif url.startswith("mysql://"):
        url = "mysql+pymysql://" + url[len("mysql://"):]
    return url


def _db() -> Engine:
    url = _url()
    if url not in _engines:
        eng = create_engine(url, pool_pre_ping=True)
        with eng.begin() as c:
            c.execute(text(
                "CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, "
                "email VARCHAR(255) NOT NULL UNIQUE, pw_salt BLOB NOT NULL, pw_hash BLOB NOT NULL, created REAL NOT NULL)"
                if eng.dialect.name == "sqlite" else
                "CREATE TABLE IF NOT EXISTS users (id SERIAL PRIMARY KEY, name TEXT NOT NULL, "
                "email VARCHAR(255) NOT NULL UNIQUE, pw_salt BYTEA NOT NULL, pw_hash BYTEA NOT NULL, created DOUBLE PRECISION NOT NULL)"
                if eng.dialect.name == "postgresql" else
                "CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY AUTO_INCREMENT, name TEXT NOT NULL, "
                "email VARCHAR(255) NOT NULL UNIQUE, pw_salt BLOB NOT NULL, pw_hash BLOB NOT NULL, created DOUBLE NOT NULL)"
            ))
            c.execute(text(
                "CREATE TABLE IF NOT EXISTS sessions (token_hash VARCHAR(64) PRIMARY KEY, user_id INTEGER NOT NULL, "
                + ("expires DOUBLE PRECISION NOT NULL)" if eng.dialect.name != "sqlite" else "expires REAL NOT NULL)")
            ))
        _engines[url] = eng
    return _engines[url]


def _hash(password: str, salt: bytes) -> bytes:
    return hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=1, dklen=32)


def _tok_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


class SignupBody(BaseModel):
    name: str
    email: str
    password: str


class LoginBody(BaseModel):
    email: str
    password: str


def _start_session(conn, user_id: int, response: Response) -> None:
    token = secrets.token_urlsafe(32)
    conn.execute(
        text("INSERT INTO sessions (token_hash, user_id, expires) VALUES (:t,:u,:e)"),
        {"t": _tok_hash(token), "u": user_id, "e": time.time() + SESSION_SECONDS},
    )
    response.set_cookie(COOKIE, token, max_age=SESSION_SECONDS, httponly=True, samesite="lax", path="/")


def current_user(yojana_session: Optional[str] = Cookie(default=None)) -> dict:
    """FastAPI dependency: returns the logged-in user or raises 401."""
    if yojana_session:
        with _db().connect() as conn:
            row = conn.execute(
                text(
                    "SELECT u.id, u.name, u.email FROM sessions s JOIN users u ON u.id=s.user_id "
                    "WHERE s.token_hash=:t AND s.expires>:now"
                ),
                {"t": _tok_hash(yojana_session), "now": time.time()},
            ).mappings().first()
        if row:
            return dict(row)
    raise HTTPException(status_code=401, detail="Please log in to continue.")


@router.post("/signup")
def signup(body: SignupBody, response: Response):
    name, email = body.name.strip(), body.email.strip().lower()
    if len(name) < 2:
        raise HTTPException(422, "Please enter your name.")
    if not EMAIL_RE.match(email):
        raise HTTPException(422, "Please enter a valid email address.")
    if len(body.password) < 8:
        raise HTTPException(422, "Password must be at least 8 characters.")
    salt = secrets.token_bytes(16)
    try:
        with _db().begin() as conn:
            conn.execute(
                text("INSERT INTO users (name,email,pw_salt,pw_hash,created) VALUES (:n,:e,:s,:h,:c)"),
                {"n": name, "e": email, "s": salt, "h": _hash(body.password, salt), "c": time.time()},
            )
            uid = conn.execute(text("SELECT id FROM users WHERE email=:e"), {"e": email}).scalar_one()
            _start_session(conn, uid, response)
    except IntegrityError:
        raise HTTPException(409, "An account with this email already exists. Please log in.")
    return {"name": name, "email": email}


@router.post("/login")
def login(body: LoginBody, response: Response):
    email = body.email.strip().lower()
    now = time.time()
    with _lock:
        recent = [t for t in _fails.get(email, []) if now - t < 300]
        _fails[email] = recent
        if len(recent) >= 5:
            raise HTTPException(429, "Too many failed attempts. Try again in a few minutes.")
    with _db().begin() as conn:
        row = conn.execute(text("SELECT * FROM users WHERE email=:e"), {"e": email}).mappings().first()
        ok = bool(row) and hmac.compare_digest(_hash(body.password, bytes(row["pw_salt"])), bytes(row["pw_hash"]))
        if not ok:
            with _lock:
                _fails.setdefault(email, []).append(now)
            raise HTTPException(401, "Incorrect email or password.")
        with _lock:
            _fails.pop(email, None)
        _start_session(conn, row["id"], response)
    return {"name": row["name"], "email": row["email"]}


@router.post("/logout")
def logout(response: Response, yojana_session: Optional[str] = Cookie(default=None)):
    if yojana_session:
        with _db().begin() as conn:
            conn.execute(text("DELETE FROM sessions WHERE token_hash=:t"), {"t": _tok_hash(yojana_session)})
    response.delete_cookie(COOKIE, path="/")
    return {"ok": True}


@router.get("/me")
def me(user: dict = Depends(current_user)):
    return {"name": user["name"], "email": user["email"]}
