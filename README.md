# Book Club

A small dashboard for a book club of two or three friends.

- **Now reading**: the current book, its cover, and the chapter everyone has reached
- **Where everyone is**: each reader's chapter
- **Margin notes**: thoughts and passages by chapter, sealed until a reader gets that far
- **Next gathering**: date, place, how far to read, who can come, and what to talk about
- **Up next**: readers take turns picking; the picker offers up to three books and the others choose
- **The verdict**: ratings, hidden until everyone has rated
- **Commonplace book**: a saved passage each week
- **Books**: everything the club has read

Widgets can be rearranged with *Edit layout*. Each device remembers its own arrangement.

## PDF reader

Open **PDF reader** from the current book or the bookshelf, then upload a PDF of up to 40 MB.
Select PDF text to highlight it or attach a comment. On scanned pages, use the freehand
highlighter and comment pins. The toolbar also has pen, line, rectangle, ellipse, text,
eraser, undo, and redo. Open a mark in **Page notes** to read or reply to its thread.

Uploaded PDFs and page annotations are stored in the local club database. The PDF renderer
loads from jsDelivr, so the browser needs access to that CDN. The sample club uses a separate database.

Use **Dark mode** in the header to choose a theme across the reading room, bookshelf, and PDF reader. The selection is saved in your browser.

## Run it

Use Python 3.10 or newer.

```sh
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
scripts/serve.sh            # http://localhost:8770
scripts/serve.sh sample     # an invented club to look around in, http://localhost:8771
```

Everything the club writes is stored in `data/`, which is never committed. Book details and covers come from
[Open Library](https://openlibrary.org).

There is no sign-in: anyone who can open the page can act as any reader. The server only listens on the machine it runs on.
Add sign-in before making it reachable from the internet.
