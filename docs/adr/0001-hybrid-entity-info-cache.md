# Hybrid local-plus-external entity info with SQLite TTL cache

The **Graph Inspector** and entity drawer need biographical and genre context beyond personal listening telemetry, without forcing users to configure new API keys or slowing down graph interactions. We will combine instant local listening stats with lazily fetched encyclopedic summaries (Wikipedia and MusicBrainz, enriched by Last.fm when configured) persisted in a dedicated SQLite cache table with a 30-day TTL and silent offline fallback.

## Considered Options

- **Local telemetry only**: Zero external network calls and simpler backend, but leaves the **Info** tab without artist biographies, origin/active era, or genre descriptions.
- **Batch enrichment upfront**: Fetch bios during dataset enrichment jobs, which keeps reads pure SQLite but forces long upfront waits for thousands of artists the user may never inspect.
- **In-memory cache only**: Avoids a schema addition, but loses cached bios on every server restart and repeats external rate-limited lookups.

## Consequences

- Opening an entity's **Info** tab always renders local stats immediately, while external bio/origin/genre fields hydrate asynchronously on first visit and load instantaneously from SQLite thereafter.
- If the machine is offline or an upstream provider rate-limits/fails, the endpoint still succeeds with local telemetry and degrades gracefully without errors.
