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

Use **Dark mode** in the header to choose a theme across the reading room, bookshelf, and PDF reader. The choice is saved per browser.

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

## Accounts

Each reader signs in with Google. Only the addresses the club knows can get in; any other Google account is turned away.
After signing in, a device stays signed in for 30 days.

One-time setup on the machine that runs the club:

1. In [Google Cloud Console](https://console.cloud.google.com/), create a project, then under
   **Google Auth Platform**: set the audience to **External** and leave it in **Testing**, and add each reader's
   Google address as a test user.
2. Create an **OAuth client** of type **Web application**. Under **Authorized JavaScript origins** add
   `http://localhost` and `http://localhost:8770` (plus the club's HTTPS address, if it is ever reachable from elsewhere).
   No redirect URI or client secret is needed.
3. Save the client id and add the readers:

```sh
scripts/accounts.sh client-id 1234-abc.apps.googleusercontent.com
scripts/accounts.sh add Sam sam@example.com
scripts/accounts.sh                      # list readers and who has signed in
scripts/accounts.sh email Sam new@example.com
scripts/accounts.sh remove Sam           # takes away sign-in; notes and ratings stay
```

The client id and the key that signs sessions are kept in `data/`, which is never committed. Deleting
`data/session.key` signs everyone out. The sample club needs no Google setup: on this machine, its sign-in page
offers the invented readers.

The server only listens on the machine it runs on.
