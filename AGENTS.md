---
description: Workspace rules for SoundWeave local data, worktrees, and server setup
---

# SoundWeave Workspace Rules

## Local Database & Git Worktrees

- **Never commit `data/`** (`data/spotify_stats.db`, `data/genre_overrides.json`, or `Spotify Extended Streaming History/`). The SQLite database contains private listening history, Spotify OAuth tokens, and local API settings.
- **Bootstrapping a fresh git worktree**: Before starting the SoundWeave backend/frontend server in a new worktree, check whether `data/spotify_stats.db` exists in the worktree root. If it is missing:
  1. Locate the main repository root via `git rev-parse --git-common-dir` (its parent directory is the main checkout).
  2. Copy `data/spotify_stats.db` and `data/genre_overrides.json` from the main checkout's `data/` folder into the worktree's `data/` folder.
  3. Note that `start.ps1` also performs this copy automatically when launching locally.
