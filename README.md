# Sonograph · Spotify History Studio

Local-first interactive analytics and graph visualization studio for your **Spotify Extended Streaming History**.

## Features
- **Local SQLite + Drag-and-Drop Multi-Dataset Support:** Automatically ingests `Spotify Extended Streaming History/` on first launch and supports dropping `.zip` or `.json` exports in the UI to add/switch profiles.
- **Live Global Cross-Filters:** Filter every chart, ranking, and graph by date range, minimum play duration, skipped/non-skipped plays, shuffle vs. intentional mode, media type (music/podcast/audiobook/video), and broad genre.
- **Overview & Smart Rankings:** Headline KPIs, monthly listening volume, broad genre breakdown, and Top Artists/Tracks/Albums ranked by Plays, Hours, **Span-Weighted Intensity** (with an adjustable age-in-library penalty slider), and **Album Depth**. Click any row for a full timeline & co-listening inspector.
- **Genre Evolution Timeline:** Streamgraph, Stacked Hours, and 100% Share views over Years, Quarters, or Months with two-tier Broad Genre → Subgenre drill-down.
- **Relationship Graph Lab:** Force-directed HTML5 Canvas graph supporting **Artists / Tracks / Genres** nodes and **Session Co-listening / Era Co-occurrence / Shared Genres** links, with Top-N, Min-Plays, Edge-Threshold, and Session-Gap sliders, community clustering, search-to-focus, and year-by-year animated playback.
- **Listening Habits & Behavior:** 7×24 hour-by-weekday heatmap, listening streaks, session duration histogram, top binge days, zero-skip gems vs. most-skipped tracks, artist discovery rate, forgotten favorites, and platform/country history.
- **Hybrid Metadata Enrichment & Editable Genre Mapping:** Works zero-key out of the box (free MusicBrainz lookups + full non-genre analytics/graphs) and supports optional Spotify Web API + Last.fm credentials stored locally for batch genres, album art, track durations, and release years. Customize genre rollups in the UI or `data/genre_overrides.json`.

## Quick Start

```powershell
.\start.ps1
```

Then open **http://localhost:5173** in your browser.
