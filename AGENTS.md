---
description: Workspace rules for SoundWeave local data, worktrees, and server setup
---

# SoundWeave Workspace Rules

## Local Database & Git Worktrees

- **Never commit `data/`** (`data/personal.db`, `data/runtime_cache.db`, `data/open_catalog.db`, legacy `data/spotify_stats.db`, `data/genre_overrides.json`, or `Spotify Extended Streaming History/`). The **Personal Store** (`data/personal.db`) contains private listening history, Spotify OAuth tokens, and local API settings. Only the CC0-licensed `catalog/open_catalog.db.gz` artifact is committed.
- **Bootstrapping a fresh git worktree**: Before starting the SoundWeave backend/frontend server in a new worktree, check whether `data/personal.db` (or legacy `data/spotify_stats.db`) exists in the worktree root. If missing:
  1. Locate the main repository root via `git rev-parse --git-common-dir` (its parent directory is the main checkout).
  2. Copy `data/personal.db` (or legacy `data/spotify_stats.db`, which auto-migrates on boot) and `data/genre_overrides.json` from the main checkout's `data/` folder into the worktree's `data/` folder.
  3. Note that `start.ps1` also performs this copy automatically when launching locally.

## Frontend Design System

- **Before building or changing UI, read [DESIGN.md](DESIGN.md).**
- Route all dialogs, confirmation prompts, and tooltips through `@base-ui/react` (`Dialog`, `AlertDialog`, `Tooltip`) and transient feedback through `sonner` (see `docs/adr/0004-base-ui-sonner-css-tokens.md`).
- Run `npm --prefix frontend run lint:design` after frontend edits to verify zero banned CSS/palette regressions (`backdrop-filter`, `transition: all`, legacy `#080b0f` / `#0f1520`).
