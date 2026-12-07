# Static Demo Mode on Cloudflare Pages with ephemeral preview proxy

SoundWeave needs a public, zero-friction demo URL for open-source visitors without exposing personal home hardware, ingesting strangers' private Spotify exports, or hitting Spotify's 5-user Development Mode OAuth cap. We will ship **Demo Mode** as a read-only static frontend build deployed on Cloudflare Pages (`*.pages.dev`, \$0) backed by a rich pre-computed JSON snapshot of a curated real-artist synthetic listener (covering all 9 views, primary sub-tabs, **Focus View**, **Entity Drawer**, and **Listening Scope** toggles, with Saved Crate persisted in browser `localStorage`), paired with a minimal Cloudflare Pages Function (\$0) that proxies ephemeral Deezer **Audio Previews** and artwork on demand without persisting proprietary URLs or personal data in git.

## Considered Options

- **Public backend allowing ephemeral BYO `.zip` uploads:** Rejected because SoundWeave's backend is single-tenant by default and ZIP ingestion spikes RAM (~300–500 MB per upload); accepting strangers' private listening histories on self-hosted hardware creates security, privacy, and abuse-mitigation overhead disproportionate to a showcase demo.
- **Client-side in-browser analytics engine (Pyodide / SQLite WASM):** Rejected because porting or bundling the Python/SQLite analytics stack in browser memory adds heavy download latency and major engineering cost while still requiring a CORS proxy for external artwork and **Audio Previews**.
- **Pure static fictional persona with geometric SVG artwork and silent audio (GitHub Pages only):** Rejected because stripping real music, album artwork, and 30-second **Audio Previews** undercuts **Time Machine** and **Relationship Graph Lab**—SoundWeave's signature experiences.
- **Hosting the public demo on the same personal host as private friends:** Rejected to keep blast radius, uptime, and public traffic spikes completely isolated from the private host and home internet connection.
- **Committing Deezer preview URLs or an author's real listening snapshot:** Rejected under ADR-0003 (Spotify/Deezer redistribution restrictions, short-lived signed preview URLs, and personal taste fingerprinting).

## Consequences

- Visitors can explore SoundWeave in ~2 seconds with zero login, zero domain cost, and global CDN uptime while a subtle **Demo Mode** banner directs them to GitHub to run with their own Spotify history.
- Unsupported custom cross-filter permutations and destructive/OAuth actions surface clear **Demo Mode** notices rather than failing silently, while Saved Crate edits persist locally in `localStorage`.
- All artwork and 30-second **Audio Previews** stay strictly ephemeral in memory via the Cloudflare Pages Function, preserving full ADR-0003 compliance.
