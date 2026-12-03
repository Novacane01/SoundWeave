# Sonograph · Spotify History Studio

A local-first interactive analytics and graph visualization studio for your **Spotify Extended Streaming History**, with optional **Live Spotify OAuth** integration.

All data is stored locally in SQLite—no cloud backend, no tracking, and works out of the box with zero API keys.

---

## Features

- **Local SQLite & Multi-Dataset Support**
  - Automatically ingests JSON files from `Spotify Extended Streaming History/` on first launch.
  - Drag-and-drop `.zip` or `.json` exports in the UI to add, compare, or switch between multiple profiles/datasets.
- **Live Global Cross-Filters**
  - Filter every chart, ranking, and graph in real time by date range, minimum play duration, skipped/non-skipped plays, shuffle vs. intentional mode, media type (music, podcast, audiobook, video), and broad genre.
- **Overview, Smart Rankings & Uniqueness Score**
  - Headline KPIs, monthly listening volume, broad genre breakdown, and Top Artists / Tracks / Albums ranked by **Plays**, **Hours**, **Span-Weighted Intensity** (with an adjustable age-in-library penalty slider), and **Album Depth**.
  - **Taste Uniqueness & Popularity Analysis** powered by Deezer (zero-key), Last.fm, or Spotify popularity data, classifying listening across Underground → Mainstream tiers.
  - Click any artist, track, or album to open an **Entity Inspector Drawer** with full history, timeline, and co-listening connections.
- **Genre Evolution Timeline**
  - Streamgraph, Stacked Hours, and 100% Share views across Years, Quarters, or Months with two-tier **Broad Genre → Subgenre** drill-down.
- **Relationship Graph Lab**
  - Interactive force-directed HTML5 Canvas graph (`d3-force`) supporting **Artists / Tracks / Genres** nodes and **Session Co-listening / Era Co-occurrence / Shared Genres** edges.
  - Configurable Top-N, Min-Plays, Edge-Threshold, and Session-Gap sliders, community clustering, search-to-focus, and year-by-year animated playback.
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

---

## Project Structure

```text
spotify_stats/
├── backend/
│   ├── app/
│   │   ├── main.py          # FastAPI routes & startup ingestion
│   │   ├── db.py            # SQLite schema & connection helpers
│   │   ├── ingest.py        # Extended Streaming History JSON/ZIP parser
│   │   ├── analytics.py     # Overview, rankings, timelines, habits queries
│   │   ├── graph.py         # Co-listening / co-occurrence graph builder
│   │   ├── enrichment.py    # MusicBrainz / Spotify / Last.fm enrichment
│   │   ├── popularity.py    # Deezer / Last.fm popularity & uniqueness scoring
│   │   ├── taxonomy.py      # Broad genre → subgenre rollup & overrides
│   │   ├── spotify_auth.py  # Spotify OAuth 2.0 PKCE authentication
│   │   ├── spotify_live.py  # Live Spotify API views & caching
│   │   └── cache.py         # Versioned in-memory analytics cache
│   └── requirements.txt
├── frontend/
│   ├── src/
│   │   ├── components/      # Views (Overview, Genres, Graph Lab, Habits, Datasets, Help)
│   │   ├── api.ts           # Typed API client
│   │   └── App.tsx
│   └── package.json
├── data/                    # Local SQLite DB & genre_overrides.json (gitignored)
├── Spotify Extended Streaming History/  # Drop your Spotify export here (gitignored)
├── spot.ipynb               # Exploratory Jupyter notebook
└── start.ps1                # One-command Windows launcher (backend + frontend)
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

**Quick Start (Windows PowerShell):**
```powershell
.\start.ps1
```

**Or start each service manually:**
```powershell
# Terminal 1 — Backend (http://127.0.0.1:8000)
python -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000

# Terminal 2 — Frontend (http://localhost:5173)
cd frontend
npm run dev
```

Open **http://localhost:5173** in your browser.

---

## Optional: Connecting Live Spotify OAuth

To enable the **Live Spotify** scope:

1. Create an app in the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard).
2. Add `http://127.0.0.1:8000/api/spotify/callback` as a **Redirect URI** (Spotify requires an explicit loopback IP literal rather than `localhost`).
3. Enter your **Client ID** in the app's **Datasets / Settings** view and click **Connect Spotify**.

---

## Privacy

Personal streaming exports (`Spotify Extended Streaming History/`), the local database (`data/spotify_stats.db`), and environment files (`.env`) are all excluded via `.gitignore` so your listening history and credentials stay strictly on your machine.
