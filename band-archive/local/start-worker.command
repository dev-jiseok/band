#!/bin/zsh
set -eu
cd "$(dirname "$0")"
if [[ -x ../.venv/bin/python ]]; then
  exec ../.venv/bin/python worker.py "$@"
fi
exec python3 worker.py "$@"
