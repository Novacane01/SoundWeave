# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Music enthusiasts & Spotify archival listeners:** People who download their Spotify Extended Streaming History exports (often spanning 5–10+ years) and want to explore listening eras, taste evolution, session co-listening relationships, and fresh recommendations without handing their data to a third-party cloud service.
- **Self-hosters & local-first listeners:** Technical or privacy-conscious users running SoundWeave locally (or self-hosting for personal use) who expect it to work zero-key out of the box and optionally link Live Spotify OAuth for current rotation.

## Product Purpose

SoundWeave is a local-first listening and taste-archaeology studio for Spotify history. It pairs a listener's archived Extended Streaming History exports with optional Live Spotify activity to surface listening eras, genre evolution, behavioral habits, session co-listening graphs, and discovery shelves—success means the listener can effortlessly jump from a current track or past era into deep entity telemetry without friction, cloud lock-in, or visual clutter.

## Positioning

Unlike cloud-hosted Spotify stat wrappers that only see Spotify's short-term Top 50 API endpoints and require uploading private history, SoundWeave runs locally on a three-tier SQLite architecture (**Personal Store**, immutable CC0 **Open Catalog**, disposable **Runtime Cache**), works zero-key out of the box with 30-second **Audio Previews** and encyclopedic bios, and combines nostalgic era exploration (**Time Machine**), force-directed co-listening graphs (**Relationship Graph Lab**), and cross-filtered analytics in one studio.

## Operating Context

- Desktop-first web application run locally (`http://localhost:5173` frontend + FastAPI backend on `127.0.0.1:8000`) across Windows/macOS/Linux monitors at realistic display scaling (`1280×620 @ 1.5×`, `1536×750 @ 1.25×`, `1920×960 @ 1×`, `2560×1320 @ 1×` per ADR-0002), plus graceful usability on narrow desktop/tablet windows (`<1040px`).
- Two distinct user modes inside one application:
  - **Experience surfaces** (`Home / Recent`, `Recommendations`, `Time Machine`, `Relationship Graph Lab`): browsing music, listening to 30s **Audio Previews**, revisiting eras, exploring relationships.
  - **Operate surfaces** (`Rankings & Stats`, `Genre Evolution`, `Habits & Behavior`, `Datasets & Spotify`, `Help Me`, `FilterBar`, `EntityDrawer`): interrogating metrics, slicing timelines, filtering datasets, managing exports, OAuth, and genre overrides.

## Capabilities and Constraints

- **Nine views + global Entity Drawer:** Listening (`Home / Recent`, `Recommendations`, `Time Machine`), Analytics (`Rankings & Stats`, `Genre Evolution`, `Relationship Graph Lab`, `Habits & Behavior`), Workspace (`Datasets & Spotify`, `Help Me`), plus slide-over **Entity Drawer** with interactive **Timeline Slice** filtering.
- **Canonical terminology:** Governed by `GLOSSARY.md` (**Listening Scope**, **Audio Preview**, **Entity Drawer**, **Timeline Slice**, **Time Machine**, **Period Card**, **Period Top Track**, **Journey Mode**, **Full Graph**, **Focus View**, **Cluster**, **Edge**, **Edge Traversal**, **Neighbor Cross-Link**, **Minimap**, **Navigation Trail**, **Graph Inspector**, **Node Artwork**).
- **Copy boundary:** Data & Catalog storage terms (**Personal Store**, **Open Catalog**, **Runtime Cache**) stay inside **Datasets & Spotify** and **Help Me** only; listener-facing views use plain music-listener language without exposing internal storage or algorithm identifiers (`SQLite`, `ms_played`, internal model slugs).
- **Privacy & zero-key constraints:** Private listening data (`data/`) is never committed; proprietary Spotify/Deezer metadata stays ephemeral in memory (ADR-0003); offline multi-scale Playwright suite (`frontend/e2e/`) must continue passing with zero backend setup.
- **Deferred / out of scope for current overhaul:** Global `⌘K` quick-jump command palette (deferred to a follow-up).

## Brand Commitments

- **Name:** SoundWeave
- **Voice:** Calm, music-literate, direct, and unpretentious—never generic SaaS hype, never blaming or cutesy in errors, always naming a clear recovery path.
- **Preserved signature experiences:** **Time Machine**'s 3D perspective sleeve carousel and liner-notes experience, and **Relationship Graph Lab**'s HTML5 Canvas `d3-force` physics, circular **Node Artwork**, **Focus View**, and **Minimap**.

## Evidence on Hand

- Offline deterministic fixtures and synthetic SVG artwork in `frontend/e2e/fixtures/` powering 21 multi-scale scenarios (`84` checks across 4 desktop viewport/DPR presets).
- Real local datasets (`data/personal.db`, gitignored) and bundled CC0 reference data (`catalog/open_catalog.db.gz`).
- No external marketing testimonials, third-party press, or cloud telemetry exist; never fabricate metrics or claims.

## Product Principles

1. **Music first, chrome second:** Artwork, era atmosphere, and listening data carry the screen; interface structure stays out of the way.
2. **Match surface craft to user intent:** Analytical views reward scanning speed and precision; listening and discovery views reward atmosphere and exploration—unified by one shared interaction grammar.
3. **Every entity is one click away from its story:** Any artist, track, album, or genre opens directly into the **Entity Drawer** (or **Graph Inspector**) with live **Timeline Slice** exploration.
4. **Local trust and honest feedback:** Destructive actions confirm or offer undo; errors state what failed and how to recover; empty states teach the next step.

## Accessibility & Inclusion

- Target **WCAG 2.2 Level AA** across all views: ≥4.5:1 text contrast (including dynamically extracted artwork accents), ≥3:1 non-text UI component and focus-indicator contrast, full keyboard navigation with visible `:focus-visible` rings, proper modal dialog focus management for **Entity Drawer**, accessible names on every icon button and form input, and comprehensive `prefers-reduced-motion` support across CSS and Canvas animations.
