"""Local web server: pages, the club's data, and spoiler rules.

There is no sign-in yet: each device says who is reading. That is fine on one machine or a private network,
and is the first thing to change before this is ever reachable from the internet.
"""
from __future__ import annotations

import os
import re
from datetime import date as Date
from pathlib import Path

import httpx
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, Field

from . import covers, db, reader

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
app.include_router(reader.router)
STATIC = Path(__file__).parent / "static"
SAMPLE = os.environ.get("BOOKCLUB_SAMPLE") == "1"
MAX_MEMBERS = 3
FILES = {p.name for p in STATIC.iterdir() if p.suffix in (".css", ".js")}
ICONS = {p.name for p in (STATIC / "icons").iterdir()}


@app.middleware("http")
async def same_site_writes(req: Request, call_next):
    """Another website open in the same browser must not be able to change the club's data."""
    if req.method not in ("GET", "HEAD") and req.headers.get("sec-fetch-site") in ("cross-site", "same-site"):
        return JSONResponse({"detail": "Blocked: request came from another site."}, 403)
    return await call_next(req)


# ---------- pages ----------
@app.get("/")
def home():
    return FileResponse(STATIC / "dashboard.html", headers={"Cache-Control": "no-cache"})


@app.get("/books")
def books_page():
    return FileResponse(STATIC / "books.html", headers={"Cache-Control": "no-cache"})


@app.get("/static/{name}")
def static(name: str):
    if name not in FILES:
        raise HTTPException(404)
    return FileResponse(STATIC / name, headers={"Cache-Control": "no-cache"})


@app.get("/icons/{name}")
def icon(name: str):
    if name not in ICONS:
        raise HTTPException(404)
    return FileResponse(STATIC / "icons" / name, headers={"Cache-Control": "max-age=86400"})


@app.get("/manifest.webmanifest")
def manifest():
    return JSONResponse({"name": "Book Club", "short_name": "Book Club", "start_url": "/", "scope": "/", "display": "standalone",
                         "background_color": "#121212", "theme_color": "#121212",
                         "icons": [{"src": f"/icons/icon-{n}.png", "sizes": f"{n}x{n}", "type": "image/png"} for n in (192, 512)]},
                        media_type="application/manifest+json")


@app.get("/covers/{cover_id}.jpg")
def cover(cover_id: int):
    if not covers.path(cover_id).exists():
        with db.connect() as c:      # only covers of books in the club, or the search preview, are ever fetched
            covers.fetch(cover_id)
            c.execute("UPDATE books SET color=? WHERE cover_id=? AND color IS NULL", (covers.color(cover_id), cover_id))
    if not covers.path(cover_id).exists():
        raise HTTPException(404)
    return FileResponse(covers.path(cover_id), headers={"Cache-Control": "max-age=604800"})


# ---------- helpers ----------
def rows(c, sql, *a):
    return [dict(r) for r in c.execute(sql, a)]


def one(c, sql, *a):
    r = c.execute(sql, a).fetchone()
    return dict(r) if r else None


def need(c, table, id_):
    r = one(c, f"SELECT * FROM {table} WHERE id=?", id_)
    if not r:
        raise HTTPException(404, f"No such {table[:-1]}.")
    return r


def turn(c, members):
    """Whose pick is next. Stored by id so removing or adding someone doesn't scramble the order."""
    if not members:
        return None
    m = one(c, "SELECT value FROM meta WHERE key='turn'")
    ids = [x["id"] for x in members]
    return int(m["value"]) if m and int(m["value"]) in ids else ids[0]


def visible_notes(c, book, me, members):
    """Notes past the reader's own chapter come back sealed: chapter and author only, never the text."""
    at = one(c, "SELECT chapter FROM progress WHERE book_id=? AND member_id=?", book["id"], me)
    at = at["chapter"] if at else 0
    out = []
    for n in rows(c, "SELECT * FROM notes WHERE book_id=? ORDER BY chapter DESC, id DESC", book["id"]):
        sealed = book["status"] == "current" and n["member_id"] != me and n["chapter"] > at
        if sealed:
            n["text"] = None
        n["sealed"] = sealed
        out.append(n)
    return out


def ratings_for(c, book, me, members):
    """Scores stay hidden until everyone has rated, so nobody is swayed."""
    got = {r["member_id"]: r for r in rows(c, "SELECT * FROM ratings WHERE book_id=?", book["id"])}
    revealed = bool(members) and all(m["id"] in got for m in members)
    return {"revealed": revealed,
            "by": [{"member_id": m["id"], "rated": m["id"] in got,
                    "stars": got[m["id"]]["stars"] if m["id"] in got and (revealed or m["id"] == me) else None,
                    "line": got[m["id"]]["line"] if m["id"] in got and (revealed or m["id"] == me) else ""} for m in members]}


# ---------- everything the dashboard shows ----------
@app.get("/api/club")
def club(me: int = 0):
    with db.connect() as c:
        members = rows(c, "SELECT id, name, color FROM members ORDER BY turn, id")
        books = rows(c, "SELECT * FROM books ORDER BY COALESCE(finished, '9999') DESC, id DESC")
        prog = rows(c, "SELECT * FROM progress")
        votes = rows(c, "SELECT * FROM votes")
        for b in books:
            b["cover"] = f"/covers/{b['cover_id']}.jpg" if b["cover_id"] else None
            b["progress"] = {p["member_id"]: p["chapter"] for p in prog if p["book_id"] == b["id"]}
            b["votes"] = [v["member_id"] for v in votes if v["book_id"] == b["id"]]
            if b["status"] != "shortlist":
                b["ratings"] = ratings_for(c, b, me, members)
                b["notes"] = visible_notes(c, b, me, members)
        g = one(c, "SELECT date, time, place, chapter FROM gathering WHERE id=1")
        if g:
            g["replies"] = {r["member_id"]: bool(r["ok"]) for r in rows(c, "SELECT * FROM replies")}
        return {"sample": SAMPLE, "today": Date.today().isoformat(), "max_members": MAX_MEMBERS, "members": members,
                "turn": turn(c, members), "current": next((b for b in books if b["status"] == "current"), None),
                "finished": [b for b in books if b["status"] == "finished"],
                "shortlist": sorted((b for b in books if b["status"] == "shortlist"), key=lambda b: (-len(b["votes"]), b["id"])),
                "gathering": g}


# ---------- members ----------
class MemberReq(BaseModel):
    name: str = Field(min_length=1, max_length=30)


def clean(s: str) -> str:
    s = re.sub(r"\s+", " ", s).strip()
    if not s:
        raise HTTPException(400, "A name is needed.")
    return s


@app.post("/api/members")
def add_member(req: MemberReq):
    name = clean(req.name)
    with db.connect() as c:
        c.execute("BEGIN IMMEDIATE")
        ms = rows(c, "SELECT * FROM members")
        if len(ms) >= MAX_MEMBERS:
            raise HTTPException(400, f"The club is full ({MAX_MEMBERS} readers).")
        if any(m["name"].lower() == name.lower() for m in ms):
            raise HTTPException(400, "That name is taken.")
        color = next(i for i in range(1, MAX_MEMBERS + 1) if i not in [m["color"] for m in ms])
        cur = c.execute("INSERT INTO members(name, color, turn) VALUES(?,?,?)", (name, color, max([m["turn"] for m in ms], default=0) + 1))
        return {"id": cur.lastrowid}


@app.patch("/api/members/{id_}")
def rename_member(id_: int, req: MemberReq):
    with db.connect() as c:
        need(c, "members", id_)
        c.execute("UPDATE members SET name=? WHERE id=?", (clean(req.name), id_))
    return {"ok": True}


# ---------- books ----------
@app.get("/api/search")
def search(q: str):
    if not 2 <= len(q.strip()) <= 120:
        return []
    try:
        return covers.search(q.strip())
    except (httpx.HTTPError, ValueError):
        raise HTTPException(502, "Open Library didn't answer. Try again in a minute.")


class BookReq(BaseModel):
    title: str = Field(min_length=1, max_length=300)
    author: str = Field("", max_length=200)
    work_key: str | None = Field(None, pattern=r"^/works/OL\d+W$")
    year: int | None = None
    pages: int | None = Field(None, ge=1, le=20000)
    cover_id: int | None = Field(None, ge=1)
    status: str = Field("shortlist", pattern="^(shortlist|finished)$")
    picked_by: int | None = None
    finished: Date | None = None


@app.post("/api/books")
def add_book(req: BookReq):
    with db.connect() as c:
        if one(c, "SELECT 1 FROM books WHERE (work_key IS NOT NULL AND work_key=?) OR (lower(title)=lower(?) AND lower(author)=lower(?))",
               req.work_key, req.title, req.author):
            raise HTTPException(409, "Already in the club's books.")
        if req.picked_by:
            need(c, "members", req.picked_by)
        color = covers.color(req.cover_id) if req.cover_id and covers.fetch(req.cover_id) else None
        done = (req.finished or Date.today()).isoformat() if req.status == "finished" else None
        cur = c.execute("INSERT INTO books(work_key,title,author,year,pages,cover_id,color,status,picked_by,finished) VALUES(?,?,?,?,?,?,?,?,?,?)",
                        (req.work_key, req.title.strip(), req.author.strip(), req.year, req.pages, req.cover_id, color, req.status, req.picked_by, done))
        return {"id": cur.lastrowid}


class BookPatch(BaseModel):
    cover_id: int | None = Field(None, ge=1)
    chapters: int | None = Field(None, ge=1, le=500)
    pages: int | None = Field(None, ge=1, le=20000)
    finished: Date | None = None


@app.patch("/api/books/{id_}")
def edit_book(id_: int, req: BookPatch):
    with db.connect() as c:
        need(c, "books", id_)
        if req.cover_id:
            if not covers.fetch(req.cover_id):
                raise HTTPException(400, "That cover couldn't be downloaded.")
            c.execute("UPDATE books SET color=? WHERE id=?", (covers.color(req.cover_id), id_))
        for k, v in req.model_dump(exclude_none=True).items():
            c.execute(f"UPDATE books SET {k}=? WHERE id=?", (str(v) if k == "finished" else v, id_))
        if req.chapters:
            c.execute("UPDATE progress SET chapter=MIN(chapter, ?) WHERE book_id=?", (req.chapters, id_))
            c.execute("UPDATE gathering SET chapter=MIN(chapter, ?) WHERE (SELECT status FROM books WHERE id=?)='current'", (req.chapters, id_))
    return {"ok": True}


@app.get("/api/books/{id_}/covers")
def cover_options(id_: int):
    with db.connect() as c:
        b = need(c, "books", id_)
    try:
        return covers.options(b["work_key"]) if b["work_key"] else []
    except (httpx.HTTPError, ValueError):
        raise HTTPException(502, "Open Library didn't answer. Try again in a minute.")


@app.delete("/api/books/{id_}")
def remove_book(id_: int):
    with db.connect() as c:
        if need(c, "books", id_)["status"] == "current":
            raise HTTPException(400, "Finish the current book first.")
        c.execute("DELETE FROM books WHERE id=?", (id_,))
    return {"ok": True}


class StartReq(BaseModel):
    chapters: int | None = Field(None, ge=1, le=500)


@app.post("/api/books/{id_}/start")
def start_book(id_: int, req: StartReq):
    with db.connect() as c:
        c.execute("BEGIN IMMEDIATE")
        b = need(c, "books", id_)
        if one(c, "SELECT 1 FROM books WHERE status='current'"):
            raise HTTPException(409, "Finish the current book first.")
        if b["status"] != "shortlist":
            raise HTTPException(400, "Only a shortlisted book can be started.")
        members = rows(c, "SELECT id FROM members ORDER BY turn, id")
        t = turn(c, members)
        c.execute("UPDATE books SET status='current', started=?, chapters=COALESCE(?, chapters), picked_by=COALESCE(picked_by, ?) WHERE id=?",
                  (Date.today().isoformat(), req.chapters, t, id_))
        ids = [m["id"] for m in members]
        if ids:
            c.execute("INSERT OR REPLACE INTO meta VALUES('turn', ?)", (str(ids[(ids.index(t) + 1) % len(ids)]),))
        c.executemany("INSERT OR IGNORE INTO progress(book_id, member_id, chapter) VALUES(?,?,0)", [(id_, m) for m in ids])
        c.execute("DELETE FROM votes")
    return {"ok": True}


@app.post("/api/books/{id_}/finish")
def finish_book(id_: int):
    with db.connect() as c:
        if need(c, "books", id_)["status"] != "current":
            raise HTTPException(400, "That isn't the current book.")
        c.execute("UPDATE books SET status='finished', finished=? WHERE id=?", (Date.today().isoformat(), id_))
        c.execute("UPDATE gathering SET chapter=NULL")
    return {"ok": True}


# ---------- reading ----------
class ProgressReq(BaseModel):
    member_id: int
    chapter: int = Field(ge=0, le=500)


@app.post("/api/progress")
def set_progress(req: ProgressReq):
    with db.connect() as c:
        need(c, "members", req.member_id)
        b = one(c, "SELECT * FROM books WHERE status='current'")
        if not b:
            raise HTTPException(400, "No book is being read.")
        ch = min(req.chapter, b["chapters"] or 500)
        c.execute("INSERT OR REPLACE INTO progress(book_id, member_id, chapter) VALUES(?,?,?)", (b["id"], req.member_id, ch))
    return {"chapter": ch}


class NoteReq(BaseModel):
    member_id: int
    book_id: int
    kind: str = Field(pattern="^(note|quote|question)$")
    chapter: int = Field(ge=0, le=500)
    text: str = Field(min_length=1, max_length=2000)


@app.post("/api/notes")
def add_note(req: NoteReq):
    if not req.text.strip():
        raise HTTPException(400, "Nothing written yet.")
    with db.connect() as c:
        need(c, "members", req.member_id)
        b = need(c, "books", req.book_id)
        if b["status"] == "shortlist":
            raise HTTPException(400, "Notes start once the book does.")
        ch = min(req.chapter, b["chapters"] or 500)
        cur = c.execute("INSERT INTO notes(book_id, member_id, kind, chapter, text) VALUES(?,?,?,?,?)",
                        (req.book_id, req.member_id, req.kind, ch, req.text.strip()))
        return {"id": cur.lastrowid}


@app.get("/api/notes/{id_}/text")
def open_sealed(id_: int):
    """'Open anyway': a deliberate tap on one sealed note."""
    with db.connect() as c:
        return {"text": need(c, "notes", id_)["text"]}


class DiscussedReq(BaseModel):
    discussed: bool


@app.post("/api/notes/{id_}/discussed")
def discussed(id_: int, req: DiscussedReq):
    with db.connect() as c:
        need(c, "notes", id_)
        c.execute("UPDATE notes SET discussed=? WHERE id=?", (req.discussed, id_))
    return {"ok": True}


@app.delete("/api/notes/{id_}")
def remove_note(id_: int, me: int):
    with db.connect() as c:
        if need(c, "notes", id_)["member_id"] != me:
            raise HTTPException(403, "Only the person who wrote it can remove it.")
        c.execute("DELETE FROM notes WHERE id=?", (id_,))
    return {"ok": True}


class RatingReq(BaseModel):
    member_id: int
    book_id: int
    stars: float = Field(ge=0.5, le=5, multiple_of=0.5)
    line: str = Field("", max_length=200)


@app.post("/api/ratings")
def rate(req: RatingReq):
    with db.connect() as c:
        need(c, "members", req.member_id)
        if need(c, "books", req.book_id)["status"] != "finished":
            raise HTTPException(400, "Ratings open when the book is finished.")
        c.execute("INSERT OR REPLACE INTO ratings VALUES(?,?,?,?)", (req.book_id, req.member_id, req.stars, req.line.strip()))
    return {"ok": True}


# ---------- choosing and meeting ----------
class VoteReq(BaseModel):
    member_id: int
    book_id: int


@app.post("/api/votes")
def vote(req: VoteReq):
    with db.connect() as c:
        need(c, "members", req.member_id)
        need(c, "books", req.book_id)
        if not c.execute("DELETE FROM votes WHERE book_id=? AND member_id=?", (req.book_id, req.member_id)).rowcount:
            c.execute("INSERT INTO votes VALUES(?,?)", (req.book_id, req.member_id))
    return {"ok": True}


class GatheringReq(BaseModel):
    date: Date | None = None
    time: str | None = Field(None, pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    place: str = Field("", max_length=200)
    chapter: int | None = Field(None, ge=1, le=500)


@app.put("/api/gathering")
def set_gathering(req: GatheringReq):
    with db.connect() as c:
        b = one(c, "SELECT chapters FROM books WHERE status='current'")
        ch = min(req.chapter, (b and b["chapters"]) or 500) if req.chapter else None
        old = one(c, "SELECT date, time FROM gathering WHERE id=1")
        d = req.date.isoformat() if req.date else None
        c.execute("INSERT OR REPLACE INTO gathering VALUES(1,?,?,?,?)", (d, req.time, req.place.strip(), ch))
        if not old or (old["date"], old["time"]) != (d, req.time):
            c.execute("DELETE FROM replies")       # a new date needs new answers
    return {"ok": True}


class ReplyReq(BaseModel):
    member_id: int
    ok: bool


@app.post("/api/replies")
def reply(req: ReplyReq):
    with db.connect() as c:
        need(c, "members", req.member_id)
        c.execute("INSERT OR REPLACE INTO replies VALUES(?,?)", (req.member_id, req.ok))
    return {"ok": True}
