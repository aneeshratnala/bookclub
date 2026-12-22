"""Sign-in with Google, limited to the club's readers.

A reader's Google address is stored on their row in `members`. Google proves who is signing in; the server then keeps
them signed in with a signed cookie that holds only their member id. Nobody else gets in, whatever Google account they use.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import os
import secrets
import time
from pathlib import Path

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse
from google.auth.transport import requests as google_requests
from google.oauth2 import id_token
from pydantic import BaseModel, Field

from . import db

router = APIRouter()
COOKIE = "bookclub_session"
DAYS = 30
ISSUERS = ("accounts.google.com", "https://accounts.google.com")
# Sample mode only: pick a reader without Google, for looking around an invented club on this machine.
TRY_OUT = os.environ.get("BOOKCLUB_SAMPLE") == "1"
OPEN = {"/login", "/auth/config", "/auth/google", "/auth/try", "/manifest.webmanifest"}
_google = google_requests.Request()


def client_id() -> str:
    """The OAuth client id from Google Cloud. It is public, but it lives in data/ so each club uses its own."""
    v = os.environ.get("GOOGLE_CLIENT_ID", "").strip()
    f = db.DATA / "google-client-id.txt"
    return v or (f.read_text().strip() if f.exists() else "")


def _secret() -> bytes:
    """Signs the session cookie. Made once and kept in data/. Deleting it signs everyone out."""
    f = db.DATA / "session.key"
    if not f.exists():
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_text(secrets.token_hex(32))
        f.chmod(0o600)
    return bytes.fromhex(f.read_text().strip())


def _sign(body: str) -> str:
    return base64.urlsafe_b64encode(hmac.new(_secret(), body.encode(), hashlib.sha256).digest()).decode().rstrip("=")


def _key(m) -> str:
    # Ties a cookie to the account it was made for, so a reader removed and re-added, or given a new address, signs in again.
    return hashlib.sha256(f"{m['id']}:{m['email'] or ''}".encode()).hexdigest()[:16]


def _cookie(m) -> str:
    body = f"{m['id']}.{int(time.time()) + DAYS * 86400}.{_key(m)}"
    return f"{body}.{_sign(body)}"


def member_for(req: Request):
    """The signed-in reader, or None."""
    raw = req.cookies.get(COOKIE, "")
    parts = raw.split(".")
    if len(parts) != 4:
        return None
    body, sig = ".".join(parts[:3]), parts[3]
    if not hmac.compare_digest(sig, _sign(body)):
        return None
    try:
        mid, exp = int(parts[0]), int(parts[1])
    except ValueError:
        return None
    if exp < time.time():
        return None
    with db.connect() as c:
        m = c.execute("SELECT id, name, email FROM members WHERE id=?", (mid,)).fetchone()
    return m if m and hmac.compare_digest(_key(m), parts[2]) else None


def _local(req: Request) -> bool:
    return (req.url.hostname or "") in ("localhost", "127.0.0.1", "::1")


def _signed_in(req: Request, m, to: str = "/"):
    out = JSONResponse({"ok": True, "to": to})
    out.set_cookie(COOKIE, _cookie(m), max_age=DAYS * 86400, httponly=True, samesite="lax", secure=not _local(req), path="/")
    return out


async def gate(req: Request, call_next):
    """Every page and API call needs a signed-in reader, apart from the sign-in page and the files it loads."""
    p = req.url.path
    if p in OPEN or p.startswith("/static/") or p.startswith("/icons/"):
        return await call_next(req)
    m = member_for(req)
    if m is None:
        if p.startswith("/api/") or req.method != "GET":
            return JSONResponse({"detail": "Signed out. Sign in again to continue."}, 401)
        return RedirectResponse("/login?next=" + p if p != "/" else "/login", 303)
    req.state.me = m["id"]
    return await call_next(req)


def me(req: Request) -> int:
    return req.state.me


# ---------- routes ----------
@router.get("/login")
def login_page():
    return FileResponse(Path(__file__).parent / "static" / "login.html", headers={"Cache-Control": "no-cache"})


@router.get("/auth/config")
def config():
    with db.connect() as c:
        ready = c.execute("SELECT COUNT(*) FROM members WHERE email IS NOT NULL").fetchone()[0]
        names = [dict(r) for r in c.execute("SELECT id, name, color FROM members ORDER BY turn, id")] if TRY_OUT else []
    return {"client_id": client_id(), "accounts": ready, "try_out": names}


class GoogleReq(BaseModel):
    credential: str = Field(min_length=20, max_length=8000)


@router.post("/auth/google")
def google(req: Request, body: GoogleReq):
    cid = client_id()
    if not cid:
        raise HTTPException(503, "Google sign-in isn't set up on this server yet.")
    try:
        info = id_token.verify_oauth2_token(body.credential, _google, cid)    # signature, audience and expiry
    except ValueError:
        raise HTTPException(401, "Google couldn't confirm that sign-in. Try again.")
    if info.get("iss") not in ISSUERS or not info.get("email_verified"):
        raise HTTPException(401, "Google couldn't confirm that address.")
    sub, email = str(info["sub"]), str(info.get("email", "")).strip().lower()
    with db.connect() as c:
        m = c.execute("SELECT id, name, email, google_sub FROM members WHERE google_sub=?", (sub,)).fetchone()
        if m is None:
            m = c.execute("SELECT id, name, email, google_sub FROM members WHERE lower(email)=? AND google_sub IS NULL", (email,)).fetchone()
            if m is None:
                raise HTTPException(403, f"{email} isn't one of the club's readers.")
            c.execute("UPDATE members SET google_sub=? WHERE id=?", (sub, m["id"]))     # from now on matched by Google's id
    return _signed_in(req, m)


class TryReq(BaseModel):
    member_id: int


@router.post("/auth/try")
def try_out(req: Request, body: TryReq):
    """Sample club only, and only from this machine: no tunnel or proxy may use it."""
    proxied = any(h in req.headers for h in ("x-forwarded-for", "forwarded", "tailscale-user-login", "cf-connecting-ip"))
    if not TRY_OUT or proxied or not _local(req) or (req.client and req.client.host not in ("127.0.0.1", "::1")):
        raise HTTPException(404)
    with db.connect() as c:
        m = c.execute("SELECT id, name, email FROM members WHERE id=?", (body.member_id,)).fetchone()
    if m is None:
        raise HTTPException(404, "No such reader.")
    return _signed_in(req, m)


@router.post("/auth/logout")
def logout():
    out = JSONResponse({"ok": True})
    out.delete_cookie(COOKIE, path="/")
    return out
