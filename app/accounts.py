"""Manage who can sign in. Run on the machine that hosts the club:

    scripts/accounts.sh                      list readers
    scripts/accounts.sh add NAME EMAIL       add a reader who signs in with that Google address
    scripts/accounts.sh email NAME EMAIL     set or change an existing reader's Google address
    scripts/accounts.sh remove NAME          take away a reader's sign-in (their notes and ratings stay)
    scripts/accounts.sh client-id ID         save the Google OAuth client id
"""
from __future__ import annotations

import re
import sys

from . import auth, db

MAX_MEMBERS = 3
EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def find(c, name):
    m = c.execute("SELECT * FROM members WHERE lower(name)=lower(?)", (name,)).fetchone()
    if not m:
        sys.exit(f"No reader called {name}. Run with no arguments to list them.")
    return m


def address(e: str) -> str:
    e = e.strip().lower()
    if not EMAIL.match(e):
        sys.exit(f"{e} doesn't look like an email address.")
    return e


def main(args):
    with db.connect() as c:
        if not args:
            ms = c.execute("SELECT * FROM members ORDER BY turn, id").fetchall()
            for m in ms:
                state = "signed in before" if m["google_sub"] else "not signed in yet" if m["email"] else "no sign-in"
                print(f"{m['name']:<16} {m['email'] or '-':<36} {state}")
            if not ms:
                print("No readers yet. Add one with: scripts/accounts.sh add NAME EMAIL")
            print(f"Google client id: {'set' if auth.client_id() else 'not set'}")
            return
        cmd, rest = args[0], args[1:]
        if cmd == "add" and len(rest) == 2:
            name, email = re.sub(r"\s+", " ", rest[0]).strip()[:30], address(rest[1])
            ms = c.execute("SELECT * FROM members").fetchall()
            if len(ms) >= MAX_MEMBERS:
                sys.exit(f"The club is full ({MAX_MEMBERS} readers).")
            if not name or any(m["name"].lower() == name.lower() for m in ms):
                sys.exit("That name is empty or taken.")
            if any((m["email"] or "").lower() == email for m in ms):
                sys.exit("That address already belongs to a reader.")
            color = next(i for i in range(1, MAX_MEMBERS + 1) if i not in [m["color"] for m in ms])
            c.execute("INSERT INTO members(name, color, turn, email) VALUES(?,?,?,?)",
                      (name, color, max([m["turn"] for m in ms], default=0) + 1, email))
            print(f"Added {name}. They can sign in with Google as {email}.")
        elif cmd == "email" and len(rest) == 2:
            m, email = find(c, rest[0]), address(rest[1])
            if c.execute("SELECT 1 FROM members WHERE lower(email)=? AND id<>?", (email, m["id"])).fetchone():
                sys.exit("That address already belongs to another reader.")
            c.execute("UPDATE members SET email=?, google_sub=NULL WHERE id=?", (email, m["id"]))
            print(f"{m['name']} now signs in as {email}.")
        elif cmd == "remove" and len(rest) == 1:
            m = find(c, rest[0])
            c.execute("UPDATE members SET email=NULL, google_sub=NULL WHERE id=?", (m["id"],))
            print(f"{m['name']} can no longer sign in. Their notes and ratings stay.")
        elif cmd == "client-id" and len(rest) == 1:
            if not rest[0].strip().endswith(".apps.googleusercontent.com"):
                sys.exit("A Google client id ends in .apps.googleusercontent.com")
            (db.DATA / "google-client-id.txt").write_text(rest[0].strip() + "\n")
            print("Saved.")
        else:
            sys.exit(__doc__)


if __name__ == "__main__":
    main(sys.argv[1:])
