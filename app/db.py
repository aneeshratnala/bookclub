"""SQLite storage. The database lives in data/ (never committed)."""
from __future__ import annotations

import os
import sqlite3
from pathlib import Path

DATA = Path(os.environ.get("BOOKCLUB_DATA") or Path(__file__).resolve().parent.parent / "data")
COVERS = DATA / "covers"

SCHEMA = """
CREATE TABLE IF NOT EXISTS members(
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, color INTEGER NOT NULL, turn INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS books(
  id INTEGER PRIMARY KEY, work_key TEXT, title TEXT NOT NULL, author TEXT NOT NULL DEFAULT '',
  year INTEGER, pages INTEGER, chapters INTEGER, cover_id INTEGER, color TEXT,
  status TEXT NOT NULL CHECK(status IN ('shortlist','current','finished')),
  picked_by INTEGER REFERENCES members(id) ON DELETE SET NULL,
  started TEXT, finished TEXT, added_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE UNIQUE INDEX IF NOT EXISTS one_current ON books(status) WHERE status='current';
CREATE TABLE IF NOT EXISTS progress(
  book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  chapter INTEGER NOT NULL, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(book_id, member_id));
CREATE TABLE IF NOT EXISTS notes(
  id INTEGER PRIMARY KEY, book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('note','quote','question')),
  chapter INTEGER NOT NULL, text TEXT NOT NULL, discussed INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS ratings(
  book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  stars REAL NOT NULL, line TEXT NOT NULL DEFAULT '', PRIMARY KEY(book_id, member_id));
CREATE TABLE IF NOT EXISTS votes(
  book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  PRIMARY KEY(book_id, member_id));
CREATE TABLE IF NOT EXISTS gathering(
  id INTEGER PRIMARY KEY CHECK(id=1), date TEXT, time TEXT, place TEXT NOT NULL DEFAULT '', chapter INTEGER);
CREATE TABLE IF NOT EXISTS replies(
  member_id INTEGER PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE, ok INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT);
"""


def connect() -> sqlite3.Connection:
    COVERS.mkdir(parents=True, exist_ok=True)
    c = sqlite3.connect(DATA / "bookclub.db", timeout=10)
    c.row_factory = sqlite3.Row
    c.execute("PRAGMA foreign_keys=ON")
    c.executescript(SCHEMA)
    return c
