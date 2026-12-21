"""Fills an empty database with an invented club so there is something to look at. Run through scripts/serve.sh sample."""
from datetime import date, timedelta

from . import covers, db

BOOKS = [  # title, author, year, pages, chapters, Open Library work, status, picked by, finished (days ago)
    ("Jane Eyre", "Charlotte Brontë", 1847, 532, 38, "finished", 0, 118),
    ("Dracula", "Bram Stoker", 1897, 418, 27, "finished", 1, 82),
    ("The Great Gatsby", "F. Scott Fitzgerald", 1925, 180, 9, "finished", 2, 55),
    ("Pride and Prejudice", "Jane Austen", 1813, 351, 61, "finished", 0, 19),
    ("Frankenstein", "Mary Shelley", 1818, 280, 24, "current", 1, None),
    ("Wuthering Heights", "Emily Brontë", 1847, 400, 34, "shortlist", 2, None),
    ("The Picture of Dorian Gray", "Oscar Wilde", 1890, 254, 20, "shortlist", 2, None),
    ("Middlemarch", "George Eliot", 1871, 800, 86, "shortlist", 2, None),
]
RATINGS = {"Jane Eyre": [(4.5, "The red room alone is worth it."), (4, "Slow start, then impossible to put down."), (5, "An instant favorite.")],
           "Dracula": [(3.5, "The first four chapters are perfect."), (4.5, "Letters and diaries done right."), (3, "Too many blood transfusions.")],
           "The Great Gatsby": [(4, "Every sentence is polished."), (2.5, "Lovely prose, dreadful people."), (5, "Better on the second read.")],
           "Pride and Prejudice": [(5, "Still the funniest book on the shelf."), (4, "Mr. Collins steals every scene.")]}
NOTES = [  # book, member, kind, chapter, text
    ("Jane Eyre", 2, "quote", 23, "I am no bird; and no net ensnares me: I am a free human being with an independent will."),
    ("Dracula", 1, "quote", 2, "Listen to them—the children of the night. What music they make!"),
    ("The Great Gatsby", 0, "quote", 9, "So we beat on, boats against the current, borne back ceaselessly into the past."),
    ("Pride and Prejudice", 0, "quote", 11, "I declare after all there is no enjoyment like reading!"),
    ("Frankenstein", 1, "note", 3, "He hears one lecture on chemistry and his whole life changes. Two pages later he has stopped writing home."),
    ("Frankenstein", 0, "quote", 5, "It was on a dreary night of November that I beheld the accomplishment of my toils."),
    ("Frankenstein", 2, "note", 8, "Justine deserved so much better than this."),
    ("Frankenstein", 2, "note", 11, "The whole book turns over here."),
    ("Frankenstein", 2, "note", 13, "The cottage chapters are the best part so far."),
    ("Frankenstein", 0, "question", 5, "Why does Victor run the moment it opens its eyes?"),
    ("Frankenstein", 1, "question", 8, "Should he have spoken up at the trial, even if nobody believed him?"),
    ("Frankenstein", 2, "question", 12, "Is the creature a reliable narrator?"),
]


def main():
    with db.connect() as c:
        if c.execute("SELECT 1 FROM members").fetchone():
            return
        who = [c.execute("INSERT INTO members(name, color, turn) VALUES(?,?,?)", (n, i + 1, i + 1)).lastrowid for i, n in enumerate(("Ada", "Bea", "Cal"))]
        today, ids = date.today(), {}
        for title, author, year, pages, chapters, status, by, ago in BOOKS:
            hit = {}
            try:
                hit = next((r for r in covers.search(f"{title} {author}") if r["title"].lower().startswith(title.lower())), {})
            except Exception:
                pass      # offline: books show as plain colored covers
            cid = hit.get("cover_id")
            color = covers.color(cid) if cid and covers.fetch(cid) else None
            ids[title] = c.execute("""INSERT INTO books(work_key,title,author,year,pages,chapters,cover_id,color,status,picked_by,started,finished)
                VALUES(?,?,?,?,?,?,?,?,?,?,?,?)""", (hit.get("work_key"), title, author, year, pages, chapters, cid, color, status, who[by],
                str(today - timedelta(days=ago + 26)) if ago else str(today - timedelta(days=12)) if status == "current" else None,
                str(today - timedelta(days=ago)) if ago else None)).lastrowid
        for t, rs in RATINGS.items():
            for m, (stars, line) in zip(who, rs):
                c.execute("INSERT INTO ratings VALUES(?,?,?,?)", (ids[t], m, stars, line))
        for t, m, kind, ch, text in NOTES:
            c.execute("INSERT INTO notes(book_id, member_id, kind, chapter, text) VALUES(?,?,?,?,?)", (ids[t], who[m], kind, ch, text))
        for m, ch in zip(who, (9, 8, 13)):
            c.execute("INSERT INTO progress(book_id, member_id, chapter) VALUES(?,?,?)", (ids["Frankenstein"], m, ch))
        c.execute("INSERT INTO votes VALUES(?,?)", (ids["The Picture of Dorian Gray"], who[1]))
        c.execute("INSERT INTO gathering VALUES(1,?,?,?,?)", (str(today + timedelta(days=6)), "19:00", "Corner café", 14))
        c.execute("INSERT INTO replies VALUES(?,1)", (who[2],))
        c.execute("INSERT INTO meta VALUES('turn', ?)", (str(who[2]),))


if __name__ == "__main__":
    main()
