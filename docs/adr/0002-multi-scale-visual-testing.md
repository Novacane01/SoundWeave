# Multi-scale visual and layout integration testing with mocked Playwright fixtures

SoundWeave's UI was originally developed at 150% Windows display scaling while relying on a private local SQLite database and live Spotify OAuth. We will run Chromium Playwright integration tests in `frontend/` across four realistic desktop viewport-and-DPR presets (`1280×620 @ 1.5×`, `1536×750 @ 1.25×`, `1920×960 @ 1×`, and `2560×1320 @ 1×`) using self-contained offline `page.route` API and media fixtures by default, alongside an optional local real-DB mode, asserting programmatic layout invariants and generating a gitignored side-by-side HTML screenshot gallery instead of pixel-diff baselines.

## Considered Options

- **Real FastAPI backend with a seeded temporary SQLite database**: Exercises backend serialization for Static Export, but still needs external Spotify OAuth/Web API mocks for Live Spotify **Listening Scope** states and adds server/database startup overhead to UI layout runs.
- **Local `data/spotify_stats.db` only**: Reflects real personal listening data, but cannot run deterministically in fresh worktrees or CI and risks exposing private listening history in snapshots.
- **Automated pixel-diff regression baselines**: Detects unintended visual drift later, but cannot evaluate whether layouts look balanced across scales today and creates constant baseline churn during active responsive layout work.
- **Raw 16:9 screen dimensions (`1280×720`, `1920×1080`)**: Overstates usable vertical space by ignoring taskbar and browser chrome, hiding viewport-fit clipping on **Time Machine** and the Relationship Graph.

## Consequences

- Default test runs work completely offline with zero backend setup and zero private data, serving local synthetic SVG artwork (**Node Artwork**, album covers, avatars) and stubbed **Audio Preview** responses so strict zero-failed-request checks stay reliable.
- Fixture payloads must stay aligned with `frontend/src/types.ts`, while the optional real-DB mode lets developers visually spot-check their actual `data/spotify_stats.db` into a gitignored gallery directory.
- Because `.app-shell` locks to `100vh` and scrolls inside `.main-scroll`, scrollable views capture both a viewport-height first-impression shot and an expanded full-content shot for side-by-side review.
