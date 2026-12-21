"""PDF storage and page annotations for the local club."""
import json
from pathlib import Path
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Query, Request, Response
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field, model_validator

from . import db

router = APIRouter()
MAX_PDF_BYTES = 40 * 1024 * 1024
Unit = Annotated[float, Field(ge=0, le=1, allow_inf_nan=False)]
Point = tuple[Unit, Unit]
PageNumber = Annotated[int, Field(ge=1, le=10000)]
MarkColor = Literal["gold", "plum", "blue", "green", "ink"] | Annotated[
    str, Field(pattern=r"^#[0-9a-fA-F]{6}$", min_length=7, max_length=7)
]


class Mark(BaseModel):
    member_id: int
    page: PageNumber
    kind: Literal["highlight", "pen", "marker", "line", "rectangle", "ellipse", "text", "pin"]
    color: MarkColor = "gold"
    width: int = Field(default=3, ge=1, le=24)
    points: list[Point] = Field(default_factory=list, max_length=2000)
    boxes: list[tuple[Unit, Unit, Unit, Unit]] = Field(default_factory=list, max_length=300)
    text: str = Field(default="", max_length=2000)
    quote: str = Field(default="", max_length=4000)

    @model_validator(mode="after")
    def validate_geometry(self):
        self.color = self.color.lower()
        self.text = self.text.strip()
        self.quote = self.quote.strip()
        if self.kind == "highlight":
            if not self.boxes or self.points or any(right <= left or bottom <= top for left, top, right, bottom in self.boxes):
                raise ValueError("Select a passage before highlighting.")
        elif self.kind in {"text", "pin"}:
            if len(self.points) != 1 or self.boxes or not self.text:
                raise ValueError("Choose a page location and enter text.")
        elif len(self.points) < 2 or self.boxes:
            raise ValueError("Draw a mark on the page.")
        elif self.kind in {"line", "rectangle", "ellipse"} and len(self.points) != 2:
            raise ValueError("A shape requires a start and end point.")
        return self


class Reply(BaseModel):
    member_id: int
    text: str = Field(min_length=1, max_length=2000)


def require(connection, table, row_id):
    if not connection.execute(f"SELECT 1 FROM {table} WHERE id = ?", (row_id,)).fetchone():
        raise HTTPException(404, "This item is no longer available.")


@router.get("/reader/{book_id}", response_class=FileResponse)
def reader_page(book_id: int):
    with db.connect() as connection:
        require(connection, "books", book_id)
    return FileResponse(Path(__file__).parent / "static" / "reader.html", headers={"Cache-Control": "no-cache"})


@router.get("/api/reader/books/{book_id}")
def documents(book_id: int):
    with db.connect() as connection:
        book = connection.execute("SELECT id, title FROM books WHERE id=?", (book_id,)).fetchone()
        if book is None:
            raise HTTPException(404, "This book is no longer available.")
        files = connection.execute(
            "SELECT id, name FROM reader_documents WHERE book_id=? ORDER BY id", (book_id,)
        ).fetchall()
    return {"book": dict(book), "documents": [dict(file) for file in files]}


@router.post("/api/reader/books/{book_id}/documents", status_code=201)
async def upload(book_id: int, request: Request, name: str = Query(min_length=1, max_length=200)):
    if request.headers.get("content-type", "").split(";")[0].strip().lower() != "application/pdf":
        raise HTTPException(415, "Choose a PDF file.")
    pdf = bytearray()
    async for chunk in request.stream():
        if len(pdf) + len(chunk) > MAX_PDF_BYTES:
            raise HTTPException(413, "PDFs can be up to 40 MB.")
        pdf.extend(chunk)
    if not pdf.startswith(b"%PDF-"):
        raise HTTPException(415, "That file does not have a PDF header.")
    with db.connect() as connection:
        require(connection, "books", book_id)
        cursor = connection.execute("INSERT INTO reader_documents(book_id, name, pdf) VALUES(?,?,?)", (book_id, name, pdf))
        return {"id": cursor.lastrowid, "name": name}


@router.get("/api/reader/documents/{document_id}/pdf")
def read_pdf(document_id: int):
    with db.connect() as connection:
        document = connection.execute("SELECT pdf FROM reader_documents WHERE id=?", (document_id,)).fetchone()
    if document is None:
        raise HTTPException(404, "This PDF is no longer available.")
    return Response(document["pdf"], media_type="application/pdf", headers={
        "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
    })


@router.get("/api/reader/documents/{document_id}/marks")
def get_marks(document_id: int, page: Annotated[int, Query(ge=1, le=10000)]):
    with db.connect() as connection:
        require(connection, "reader_documents", document_id)
        marks = connection.execute(
            "SELECT id, member_id, payload FROM reader_marks WHERE document_id=? AND page=? ORDER BY id",
            (document_id, page),
        ).fetchall()
        replies = connection.execute(
            """SELECT r.id, r.mark_id, r.member_id, r.text
               FROM reader_replies r JOIN reader_marks m ON r.mark_id=m.id
               WHERE m.document_id=? AND m.page=? ORDER BY r.id""", (document_id, page),
        ).fetchall()
    by_mark = {}
    for reply in replies:
        by_mark.setdefault(reply["mark_id"], []).append(dict(reply))
    return [
        {**json.loads(mark["payload"]), "id": mark["id"], "member_id": mark["member_id"],
         "replies": by_mark.get(mark["id"], [])}
        for mark in marks
    ]


@router.post("/api/reader/documents/{document_id}/marks", status_code=201)
def add_mark(document_id: int, mark: Mark):
    with db.connect() as connection:
        require(connection, "reader_documents", document_id)
        require(connection, "members", mark.member_id)
        data = mark.model_dump_json(exclude={"member_id", "page"})
        cursor = connection.execute(
            "INSERT INTO reader_marks(document_id, member_id, page, payload) VALUES(?,?,?,?)",
            (document_id, mark.member_id, mark.page, data),
        )
        return {"id": cursor.lastrowid}


@router.post("/api/reader/marks/{mark_id}/replies", status_code=201)
def add_reply(mark_id: int, reply: Reply):
    text = reply.text.strip()
    if not text:
        raise HTTPException(400, "Write a reply first.")
    with db.connect() as connection:
        require(connection, "reader_marks", mark_id)
        require(connection, "members", reply.member_id)
        cursor = connection.execute(
            "INSERT INTO reader_replies(mark_id, member_id, text) VALUES(?,?,?)",
            (mark_id, reply.member_id, text),
        )
        return {"id": cursor.lastrowid}


@router.delete("/api/reader/marks/{mark_id}")
def delete_mark(mark_id: int, me: int):
    with db.connect() as connection:
        mark = connection.execute("SELECT member_id FROM reader_marks WHERE id=?", (mark_id,)).fetchone()
        if mark is None:
            return {"ok": True}
        if mark["member_id"] != me:
            raise HTTPException(403, "Only the reader who made this mark can erase it.")
        connection.execute("DELETE FROM reader_marks WHERE id=?", (mark_id,))
    return {"ok": True}
