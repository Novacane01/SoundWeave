<p align="center">
  <img src="docs/assets/soundweave-logo-dark.jpg" alt="SoundWeave" width="380" />
</p>

# SoundWeave · Spotify History Studio

A local-first interactive analytics and graph visualization studio for your **Spotify Extended Streaming History**, with optional **Live Spotify OAuth** integration.

All data is stored locally in SQLite—no cloud backend, no tracking, and works out of the box with zero API keys.

---

## Features

- **Home / Recent Listening (Listening Workspace)**
  - Spotify-home-style default landing view with a **Jump Back In** hero (live Now Playing / Last Played track + Last Album), **Recent Albums** and **Recent Artists** shelves, a **Recent Plays** timeline, and a **Your Current Vibe** genre pulse strip.
  - Defaults to **Live Recent** when Spotify is connected with automatic fallback to your latest **Static Export** window, plus a quick `Live Recent | Static Export` toggle.
- **Personalized Music Recommendations (Zero-Key)**
  - Powered by Deezer's free public API (related artists, top tracks/albums, genre charts, and inline **30-second audio previews**) with an optional **Last.fm** similarity boost when configured.
  - Three curated discovery shelves across **Tracks, Artists, and Albums** (strictly limited to 1 track per artist per shelf for maximum variety):
    - **On Your Vibe** — tailored to your recent rotation, with an optional *Allow deep cuts by known artists* toggle.
    - **Outside Your Vibe** — contrasting genre wildcards with a *Try another genre* picker.
    - **Past Genre Throwback** — detects dormant genres from your earlier listening history, pairing fresh discoveries with badged *From your vault* rediscoveries.
  - Persists your **Saved Crate** bookmarks and **Dismissed** items locally in SQLite.
- **Time Machine (Chronological Era Explorer)**
  - Interactive 3D perspective sleeve carousel that lets you travel through your **Static Export** history one **Period Card** at a time across **Months, Quarters, or Years** for **Tracks, Artists, or Genres**.
  - Pairs each period's **Period Top Track** (ranked by listening time or play count) with its 30-second **Audio Preview**, `#2–#5` runners-up liner notes, era-colored atmosphere, and auto-advancing **Journey Mode**.
- **Rankings & Stats, Release Decades & Uniqueness Score (Analytics Workspace)**
  - Analytics views default to **Last 12 Months** (Live Spotify **Listening Scope** when connected) with one-click switching to **All-Time Export**, paired with a global cross-filter bar (date range, min play duration, skipped/non-skipped, shuffle vs. intentional, media type, and broad genre).
  - Headline KPIs, monthly listening volume, broad genre breakdown, **Release Decade Spread** (in both Live and Static Export modes), and Top Artists / Tracks / Albums ranked by **Plays**, **Hours**, **Span-Weighted Intensity**, and **Album Depth**.
  - **Taste Uniqueness & Popularity Analysis** powered by Deezer (zero-key), Last.fm, or Spotify popularity data, classifying listening across Underground → Mainstream tiers.
  - Click any artist, track, album, or genre to open the global **Entity Drawer** with interactive **Timeline Slice** filtering (click, drag-to-zoom, double-click drill-down), co-listening companions, and a hybrid **Entity Info** tab (local telemetry + Wikipedia/MusicBrainz/Last.fm summaries cached locally in SQLite).
- **Local SQLite & Multi-Dataset Support**
  - Automatically ingests JSON files from `Spotify Extended Streaming History/` on first launch.
  - Drag-and-drop `.zip` or `.json` exports in the UI to add, compare, or switch between multiple profiles/datasets.
- **Genre Evolution Timeline**
  - Streamgraph, Stacked Hours, and 100% Share views across Years, Quarters, or Months with two-tier **Broad Genre → Subgenre** drill-down.
- **Relationship Graph Lab**
  - Interactive force-directed HTML5 Canvas graph (`d3-force`) with circular **Node Artwork** rings supporting **Artists / Tracks / Genres** nodes and **Session Co-listening / Era Co-occurrence / Shared Genres** edges.
  - Supports **Full Graph** exploration (Top-N, Min-Plays, Edge-Threshold, and Session-Gap tuning, **Cluster** isolation, search-to-focus, and year-by-year animated playback) plus an isolated **Focus View** with **Edge Traversal**, **Neighbor Cross-Links**, **Navigation Trail** breadcrumbs, a compact PiP **Minimap**, hover/focus **Audio Previews**, and the tabbed **Graph Inspector** (Connections, Timeline, and Entity Info).
- **Listening Habits & Behavior**
  - 7×24 hour-by-weekday heatmap, listening streaks, session duration histogram, top binge days, zero-skip gems vs. most-skipped tracks, artist discovery rate, forgotten favorites, and platform/country history.
- **Live Spotify Integration (Optional)**
  - Connect your Spotify account via **OAuth 2.0 PKCE** to view live top artists/tracks (4 weeks, 6 months, ~1 year), recently played tracks, and saved library insights alongside your historical export.
- **Hybrid Metadata Enrichment & Custom Genre Taxonomy**
  - Works zero-key out of the box using free MusicBrainz and Deezer lookups.
  - Optionally configure Spotify Web API and Last.fm credentials locally for richer genres, album art, track durations, and release years.
  - Customize genre rollups in the UI or directly in `data/genre_overrides.json`.

---

## Tech Stack

- **Backend:** Python, FastAPI, Uvicorn, SQLite, `httpx`, Pydantic
- **Frontend:** React 18, TypeScript, Vite, Recharts, `d3-force`, Lucide Icons
- **Testing:** Playwright (`@playwright/test`, Chromium), `pytest`, Node test runner (`node:test`)

---

## Project Structure

```text
Soundweave/
├── backend/
│   ├── app/
│   │   ├── main.py            # FastAPI routes & startup ingestion
│   │   ├── config.py          # Local data paths & app configuration
│   │   ├── db.py              # SQLite schema & connection helpers
│   │   ├── ingest.py          # Extended Streaming History JSON/ZIP parser
│   │   ├── home.py            # Home / Recent listening service (Live + Export)
│   │   ├── recommendations.py # Zero-key Deezer + Last.fm recommendation engine
│   │   ├── analytics.py       # Overview, rankings, timelines, Time Machine & habits queries
│   │   ├── graph.py           # Co-listening / co-occurrence graph builder
│   │   ├── audio_preview.py   # 30s Audio Preview lookup & SQLite cache
│   │   ├── entity_info.py     # Hybrid local + Wikipedia/MusicBrainz/Last.fm bio cache
│   │   ├── enrichment.py      # MusicBrainz / Spotify / Last.fm / iTunes enrichment
│   │   ├── popularity.py      # Deezer / Last.fm popularity & uniqueness scoring
│   │   ├── taxonomy.py        # Broad genre → subgenre rollup & overrides
│   │   ├── spotify_auth.py    # Spotify OAuth 2.0 PKCE authentication
│   │   ├── spotify_live.py    # Live Spotify API views & caching
│   │   └── cache.py           # Versioned in-memory analytics cache
│   ├── tests/                 # Backend pytest unit tests
│   └── requirements.txt
├── frontend/
│   ├── src/
│   │   ├── components/        # Views (Home, Recommendations, Time Machine, Rankings & Stats, Genres, Graph Lab, Habits, Datasets, Help) & overlays
│   │   ├── api.ts             # Typed API client
│   │   └── App.tsx
│   ├── e2e/                   # Multi-scale Playwright visual & layout integration tests + HTML gallery generator
│   ├── tests/                 # Frontend unit tests (node:test)
│   ├── playwright.config.ts   # 4 desktop viewport/DPR presets
│   └── package.json
├── docs/
│   └── adr/                   # Architecture Decision Records
├── GLOSSARY.md                # Canonical SoundWeave domain language
├── data/                      # Local SQLite DB & genre_overrides.json (gitignored)
├── Spotify Extended Streaming History/  # Drop your Spotify export here (gitignored)
├── spot.ipynb                 # Exploratory Jupyter notebook
└── start.ps1                  # One-command Windows launcher (backend + frontend + worktree DB bootstrap)
```

---

## Getting Started

### Prerequisites

- **Python 3.10+**
- **Node.js 18+** & **npm**

### 1. Install Dependencies

**Backend:**
```powershell
pip install -r backend/requirements.txt
```

**Frontend:**
```powershell
cd frontend
npm install
cd ..
```

### 2. Add Your Spotify Data

1. Request your **Extended Streaming History** from your [Spotify Privacy Settings](https://www.spotify.com/account/privacy/).
2. Extract the archive into a folder named `Spotify Extended Streaming History/` in the project root (or upload the `.zip`/`.json` files directly from the **Datasets** tab after launching).

### 3. Run the App

**Option A — One-Command Docker (Windows / macOS / Linux):**
```bash
docker compose up --build
```
Open **http://127.0.0.1:8000** in your browser. FastAPI serves both the API and the pre-built React studio in a single container, storing your **Personal Store** in `./data/`.

**Option B — Local Quick Start Scripts:**
```powershell
# Windows PowerShell (dev mode: http://localhost:5173)
.\start.ps1

# Windows PowerShell (single-process production build: http://127.0.0.1:8000)
.\start.ps1 -Production
```
```bash
# macOS / Linux (dev mode: http://localhost:5173)
./start.sh

# macOS / Linux (single-process production build: http://127.0.0.1:8000)
./start.sh --production
```

**Option C — Start each service manually:**
```powershell
# Terminal 1 — Backend (http://127.0.0.1:8000)
python -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000

# Terminal 2 — Frontend (http://localhost:5173)
cd frontend
npm run dev
```

Open **http://localhost:5173** in your browser.

> **Git worktrees:** When launching from a fresh git worktree, `start.ps1` and `start.sh` automatically copy `data/personal.db` (or legacy `data/spotify_stats.db`) and `data/genre_overrides.json` from the main checkout so your local **Personal Store** is ready immediately without being tracked in git.

---

## Hosted Mode (Invite-Only Sharing for Friends via Tailscale Funnel)

Because Spotify's Web API Development Mode hard-caps any single Client ID at **5 manually allowlisted users**, SoundWeave includes an optional **Hosted Mode** (see [ADR-0007](docs/adr/0007-hosted-mode-tailscale-funnel-and-spotify-boundary.md)) for privately sharing one instance with up to 4 friends—with **zero router port forwarding**, **zero custom domain cost**, and **strict per-listener Personal Store isolation** (`data/users/<username>/personal.db`):

1. Copy `.env.example` to `.env` and configure:
   ```dotenv
   SOUNDWEAVE_HOSTED_MODE=true
   SOUNDWEAVE_SECRET_KEY=<generate with: python -c "import secrets; print(secrets.token_urlsafe(48))">
   SOUNDWEAVE_PUBLIC_ORIGIN=https://<your-machine>.<your-tailnet>.ts.net
   SPOTIFY_CLIENT_ID=<your Spotify Developer Dashboard Client ID>
   ```
2. Provision invite-only accounts (stored as salted `scrypt` hashes in gitignored `data/users.json`—zero public self-signup):
   ```bash
   PYTHONPATH=backend python -m app.manage_users add you --display-name "Your Name" --admin
   PYTHONPATH=backend python -m app.manage_users add alice --display-name "Alice"
   ```
3. Add `https://<your-machine>.<your-tailnet>.ts.net/api/spotify/callback` to your Spotify Developer Dashboard **Redirect URIs**, and add your friends' Spotify emails under **User Management** (up to 5 total users).
4. Start SoundWeave (`docker compose up -d --build` or `.\start.ps1 -Production`) and expose port `8000` over HTTPS with Tailscale Funnel:
   ```bash
   tailscale funnel --bg --https=443 8000
   ```
Friends simply open your `https://<your-machine>.<your-tailnet>.ts.net` link in any browser (no Tailscale app or local install needed), sign in with their invite passphrase, and optionally click **Connect Spotify Account**. Stored Spotify OAuth tokens are encrypted at rest with `SOUNDWEAVE_SECRET_KEY`.

---

## Deploying Static Demo Mode (Cloudflare Pages, \$0)

SoundWeave ships a read-only static **Demo Mode** powered by a curated synthetic listening snapshot (`frontend/public/demo/snapshot.json`) plus \$0 Cloudflare Pages Functions (`frontend/functions/api/`) for ephemeral Deezer 30-second **Audio Previews**, artwork, and Wikipedia bios (preserving full [ADR-0003](docs/adr/0003-three-tier-open-catalog-split.md) compliance—see [ADR-0006](docs/adr/0006-static-demo-mode-with-ephemeral-preview-proxy.md)):

- **Regenerate the demo snapshot** (runs 100% offline against `catalog/open_catalog.db.gz`):
  ```bash
  python scripts/generate_demo_snapshot.py
  ```
- **Build Demo Mode locally:**
  ```bash
  npm --prefix frontend run build:demo
  ```
- **Deploy to Cloudflare Pages (\$0):** Connect your GitHub repo in Cloudflare Pages with root directory `frontend`, build command `npm run build:demo`, and output directory `dist` (Cloudflare automatically deploys `frontend/functions/` alongside `dist/`).

---

## Testing & Multi-Scale Visual Verification

### Multi-Scale Playwright Integration Suite (Frontend)

SoundWeave includes a Chromium Playwright suite in `frontend/e2e/` that tests all 9 views and key interactive states (**Entity Drawer** + **Timeline Slice**, **Time Machine** navigation, **Relationship Graph Lab** **Full Graph** / **Focus View** / **Graph Inspector** / popovers, Saved Crate + **Audio Preview** dock, and both **Static Export** & **Live Spotify** scopes) across four browser-chrome-adjusted desktop presets:

- `1280×620 @ 1.5×` (1080p @ 150% display scaling)
- `1536×750 @ 1.25×` (1080p @ 125% display scaling)
- `1920×960 @ 1×` (1080p @ 100% display scaling)
- `2560×1320 @ 1×` (1440p @ 100% display scaling)

Default runs use self-contained offline `page.route` fixtures and synthetic SVG artwork—requiring **zero backend setup, zero internet access, and zero private data**. Each run enforces programmatic invariants (no horizontal overflow, no clipped controls or sidebar items, no overlapping HUDs/overlays, viewport-fit integrity on **Time Machine** and **Relationship Graph Lab**, valid Recharts/canvas DPR sizing, and zero console/page/network errors) and generates a gitignored side-by-side HTML screenshot gallery at `frontend/test-results/visual-audit/index.html`.

**First-time browser install:**
```powershell
cd frontend
npx playwright install chromium
```

**Run commands (from `frontend/`):**
```powershell
npm run test:visual        # Strict offline regression run (fails on any layout/runtime violation) + HTML gallery
npm run test:visual:audit  # Captures all 84 checks without early-failing so you can inspect every issue in the gallery
npm run test:visual:real   # Spot-check against your live local backend & data/spotify_stats.db (gitignored output)
npm run test:visual:gallery # Regenerate index.html from existing capture manifests
```

### Unit Tests & Production Build

```powershell
# Backend unit tests
pytest backend/tests

# Frontend TypeScript + Vite build check
cd frontend
npm run build
```

---

## Documentation & Architecture

- **[GLOSSARY.md](GLOSSARY.md)** — Canonical SoundWeave domain terms (**Listening Scope**, **Entity Drawer**, **Timeline Slice**, **Time Machine**, **Focus View**, **Graph Inspector**, etc.).
- **Architecture Decision Records (`docs/adr/`)**:
  - [0001-hybrid-entity-info-cache.md](docs/adr/0001-hybrid-entity-info-cache.md) — Hybrid local-plus-external entity info with SQLite 30-day TTL cache.
  - [0002-multi-scale-visual-testing.md](docs/adr/0002-multi-scale-visual-testing.md) — Multi-scale visual & layout integration testing with offline Playwright fixtures.
  - [0003-three-tier-open-catalog-split.md](docs/adr/0003-three-tier-open-catalog-split.md) — Three-tier SQLite split (**Personal Store**, CC0 **Open Catalog**, disposable **Runtime Cache**).
  - [0004-base-ui-sonner-css-tokens.md](docs/adr/0004-base-ui-sonner-css-tokens.md) — Accessible overlays via `@base-ui/react`, `sonner` toasts, and semantic CSS tokens.
  - [0005-directed-intentional-transitions.md](docs/adr/0005-directed-intentional-transitions.md) — Directed **Intentional Transitions** in the Relationship Graph.
  - [0006-static-demo-mode-with-ephemeral-preview-proxy.md](docs/adr/0006-static-demo-mode-with-ephemeral-preview-proxy.md) — Static Cloudflare Pages **Demo Mode** with ephemeral preview proxy.
  - [0007-hosted-mode-tailscale-funnel-and-spotify-boundary.md](docs/adr/0007-hosted-mode-tailscale-funnel-and-spotify-boundary.md) — Invite-only **Hosted Mode** over Tailscale Funnel with per-listener **Personal Store** isolation.

---

## Optional: Connecting Live Spotify OAuth

To enable the **Live Spotify** scope:

1. Create an app in the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard).
2. Add `http://127.0.0.1:8000/api/spotify/callback` as a **Redirect URI** (Spotify requires an explicit loopback IP literal rather than `localhost`).
3. Enter your **Client ID** in the app's **Datasets / Settings** view and click **Connect Spotify**.

---

## Privacy

Personal streaming exports (`Spotify Extended Streaming History/`), the local database (`data/spotify_stats.db`), environment files (`.env`), and visual test captures (`frontend/test-results/`) are all excluded via `.gitignore` so your listening history, screenshots, and credentials stay strictly on your machine.
