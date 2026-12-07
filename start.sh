#!/usr/bin/env bash
# Launch SoundWeave · Spotify History Studio (macOS / Linux)
# Pass --production to build frontend/dist and run single-process on http://127.0.0.1:8000.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

# Bootstrap fresh git worktree data/ from the main checkout if needed
if [[ ! -f "data/personal.db" && ! -f "data/spotify_stats.db" ]]; then
  if git_common_dir="$(git rev-parse --git-common-dir 2>/dev/null || true)" && [[ -n "$git_common_dir" ]]; then
    main_root="$(cd "$(dirname "$git_common_dir")" && pwd)"
    if [[ -f "$main_root/data/personal.db" ]]; then
      echo "Bootstrapping worktree data/ from $main_root (personal.db)..."
      mkdir -p data
      cp "$main_root/data/personal.db" data/personal.db
    elif [[ -f "$main_root/data/spotify_stats.db" ]]; then
      echo "Bootstrapping worktree data/ from $main_root (legacy spotify_stats.db)..."
      mkdir -p data
      cp "$main_root/data/spotify_stats.db" data/spotify_stats.db
    fi
    if [[ -f "$main_root/data/genre_overrides.json" ]]; then
      mkdir -p data
      cp "$main_root/data/genre_overrides.json" data/genre_overrides.json
    fi
  fi
fi

resolve_python() {
  if [[ -n "${SOUNDWEAVE_PYTHON:-}" && -x "${SOUNDWEAVE_PYTHON}" ]]; then
    echo "$SOUNDWEAVE_PYTHON"
    return
  fi
  for candidate in ".venv/bin/python" "backend/.venv/bin/python"; do
    if [[ -x "$candidate" ]]; then
      echo "$candidate"
      return
    fi
  done
  if command -v python3 >/dev/null 2>&1; then
    command -v python3
    return
  fi
  if command -v python >/dev/null 2>&1; then
    command -v python
    return
  fi
  echo "Error: Python 3.10+ not found on PATH. Install Python or set SOUNDWEAVE_PYTHON." >&2
  exit 1
}

PYTHON_BIN="$(resolve_python)"

if [[ "${1:-}" == "--production" ]]; then
  if [[ ! -f "frontend/dist/index.html" ]]; then
    echo "Building frontend bundle..."
    npm --prefix frontend run build
  fi
  echo "Starting SoundWeave (single-process) on http://127.0.0.1:8000 ..."
  exec "$PYTHON_BIN" -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000
fi

echo "Starting FastAPI backend on http://127.0.0.1:8000 ..."
"$PYTHON_BIN" -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000 &
BACKEND_PID=$!

cleanup() {
  if kill -0 "$BACKEND_PID" 2>/dev/null; then
    echo "Stopping backend..."
    kill "$BACKEND_PID" 2>/dev/null || true
    wait "$BACKEND_PID" 2>/dev/null || true
  fi
}
trap cleanup EXIT INT TERM

echo "Starting Vite frontend on http://localhost:5173 ..."
npm --prefix frontend run dev
