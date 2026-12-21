#!/bin/zsh
# scripts/serve.sh          the club        http://localhost:8770
# scripts/serve.sh sample   an invented one http://localhost:8771
cd "$(dirname "$0")/.."
PORT=8770
if [[ "$1" == sample ]]; then
  export BOOKCLUB_SAMPLE=1 BOOKCLUB_DATA="$PWD/data/sample"
  PORT=8771
  .venv/bin/python -m app.sample || exit $?
fi
exec .venv/bin/python -m uvicorn app.server:app --host 127.0.0.1 --port $PORT
