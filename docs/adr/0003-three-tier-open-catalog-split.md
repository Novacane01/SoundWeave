# Three-tier SQLite split with CC0 Open Catalog and ephemeral proprietary lookups

SoundWeave previously stored personal listening history, OAuth secrets, and third-party catalog metadata in a single local SQLite file, making initial enrichment slow for large libraries while mixing personal data with Spotify and Deezer API content that cannot legally be redistributed or compiled into a shared database. We will split persistence into three attached SQLite databases—a gitignored **Personal Store**, an immutable CC0-licensed **Open Catalog** committed to the repository as a compressed artifact built from public MusicBrainz and ListenBrainz dumps, and a gitignored **Runtime Cache** for on-the-fly open-licensed misses—while keeping Deezer strictly ephemeral (in-memory TTL only) and Spotify strictly limited to optional Live Spotify OAuth.

## Considered Options

- **Commit metadata exported from the author's local database (Spotify + Deezer + MusicBrainz):** Rejected because both Spotify Developer Terms and Deezer API Terms prohibit compiling or redistributing their metadata/images into a shared database, and exporting only one listener's artist roster fingerprints personal listening taste in git history.
- **Two-file split (Personal DB + writable local Catalog DB hydrated from seed):** Rejected because mixing committed seed updates with runtime misses makes catalog refreshes and cache resets harder than keeping the **Open Catalog** strictly read-only and isolating misses in a disposable **Runtime Cache**.
- **Pure open stack everywhere (dropping Deezer completely):** Rejected because MusicBrainz and Cover Art Archive do not provide 30-second **Audio Previews** and Wikimedia Commons has sparse portrait coverage for newer or indie artists; keeping Deezer strictly in-memory preserves UX without violating storage/redistribution terms or blocking future public self-hosting.
- **Include popular tracks in the committed seed (via GitHub Releases):** Deferred to keep git distribution simple and compact (~8–10 MB gzipped for the top 100k global artists), fetching track release years, durations, and track popularity lazily from MusicBrainz and ListenBrainz into the **Runtime Cache**.

## Consequences

- New users get instantaneous genre, ListenBrainz popularity, alias matching, and biographical context (origin, active years, artist type) for the top 100k global artists with zero API calls, and zero personal data is ever mixed into committed files.
- Popularity for Taste Uniqueness & Entity Drawer resolves ephemerally on the fly via Deezer's public fan index (strictly in-memory TTL cache, zero Deezer rows written to SQLite) for well-calibrated mainstream-to-underground spread, falling back offline to **Open Catalog** ListenBrainz CC0 listener counts (which also power global catalog ranking and name-collision resolution).
- Artist portraits and album covers resolve lazily through an in-memory TTL artwork endpoint (Deezer / Cover Art Archive / Wikimedia) rather than writing proprietary CDN URLs to disk, keeping the persistence layer ready for future public self-hosting.
- Personal `genre_overrides.json` rules layer via a small override table in the **Personal Store** rather than mutating shared catalog rows in-place, and existing local `spotify_stats.db` installations migrate automatically on startup while preserving the legacy file as a backup.
