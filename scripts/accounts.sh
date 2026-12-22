#!/bin/zsh
# Who can sign in. Run with no arguments to list readers; see app/accounts.py for the commands.
# scripts/accounts.sh sample ...   does the same for the sample club.
cd "$(dirname "$0")/.."
if [[ "$1" == sample ]]; then export BOOKCLUB_DATA="$PWD/data/sample"; shift; fi
exec .venv/bin/python -m app.accounts "$@"
