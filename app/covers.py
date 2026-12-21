"""Book lookup and covers from Open Library (free, no key). Covers are saved locally the first time they're needed."""
from __future__ import annotations

import colorsys
import io

import httpx
from PIL import Image

from . import db

UA = {"User-Agent": "bookclub-app"}
FIELDS = "key,title,author_name,cover_i,first_publish_year,number_of_pages_median,edition_count"


def search(q: str) -> list[dict]:
    r = httpx.get("https://openlibrary.org/search.json", params={"q": q, "limit": 12, "fields": FIELDS}, headers=UA, timeout=15)
    r.raise_for_status()
    docs = r.json().get("docs", [])
    # Same book listed several times: the entry with the most editions is the one people mean, and carries the best-known cover
    docs.sort(key=lambda d: -(d.get("edition_count") or 0))
    seen, out = set(), []
    for d in docs:
        author = (d.get("author_name") or [""])[0]
        k = (d.get("title", "").lower(), author.lower())
        if k in seen or not d.get("title"):
            continue
        seen.add(k)
        out.append({"work_key": d.get("key"), "title": d["title"], "author": author, "year": d.get("first_publish_year"),
                    "pages": d.get("number_of_pages_median"), "cover_id": d.get("cover_i")})
    return out[:8]


def options(work_key: str) -> list[int]:
    """Every cover Open Library holds for a book, so the club can pick the edition it knows."""
    r = httpx.get(f"https://openlibrary.org{work_key}.json", headers=UA, timeout=15, follow_redirects=True)
    r.raise_for_status()
    return [c for c in r.json().get("covers", []) if isinstance(c, int) and c > 0][:12]


def path(cover_id: int):
    return db.COVERS / f"{int(cover_id)}.jpg"


def fetch(cover_id: int) -> bool:
    p = path(cover_id)
    if p.exists():
        return True
    try:
        r = httpx.get(f"https://covers.openlibrary.org/b/id/{int(cover_id)}-L.jpg", headers=UA, timeout=20, follow_redirects=True)
        r.raise_for_status()
        im = Image.open(io.BytesIO(r.content)).convert("RGB")
        if im.width < 40:          # Open Library's 1px "no cover" image
            return False
        im.thumbnail((600, 900))
        db.COVERS.mkdir(parents=True, exist_ok=True)
        tmp = p.with_suffix(".tmp")
        im.save(tmp, "JPEG", quality=88)
        tmp.replace(p)
        return True
    except (httpx.HTTPError, OSError):
        return False


def color(cover_id: int) -> str | None:
    """The cover's main color, used for the book's spine. Favors real color over paper white and ink black."""
    p = path(cover_id)
    if not p.exists():
        return None
    im = Image.open(p).convert("RGB").resize((60, 90)).quantize(8).convert("RGB")
    best, score = None, -1.0
    for n, (r, g, b) in im.getcolors(5400):
        _, l, s = colorsys.rgb_to_hls(r / 255, g / 255, b / 255)
        w = n * (0.25 + s) * (0.3 if l > .85 or l < .08 else 1)
        if w > score:
            best, score = (r, g, b), w
    h, l, s = colorsys.rgb_to_hls(*(x / 255 for x in best))
    r, g, b = colorsys.hls_to_rgb(h, min(max(l, .2), .55), min(s, .7))     # deep enough for light lettering
    return "#%02x%02x%02x" % tuple(round(x * 255) for x in (r, g, b))
