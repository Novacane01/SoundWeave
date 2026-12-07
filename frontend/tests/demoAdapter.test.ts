import assert from "node:assert/strict";
import test from "node:test";

import { createDemoTransport, type DemoSnapshot } from "../src/demoAdapter.ts";
import type { GlobalFilters, RecommendationItem } from "../src/types.ts";

function makeMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
}

function makeMinimalSnapshot(): DemoSnapshot {
  const recItem: RecommendationItem = {
    item_key: "track:caribou:odessa",
    entity_type: "track",
    title: "Odessa",
    subtitle: "Caribou",
    album_name: "Swim",
    image_url: "/api/artwork/image?type=track&name=Odessa&artist=Caribou",
    preview_url: null,
    spotify_url: "https://open.spotify.com/search/Odessa",
    genre: "Electronic",
    reason: "Matches your synth rotation",
    shelf: "vibe",
    novelty: "new",
    novelty_label: "Fresh discovery",
    popularity: 68,
    release_year: 2010,
    is_saved: false,
  };

  return {
    version: 1,
    generated_at: "2026-07-01T12:00:00Z",
    dataset: {
      id: 1,
      name: "Demo Listener (2020–2026)",
      source_type: "demo",
      created_at: "2026-07-01T12:00:00Z",
      total_rows: 12000,
      music_rows: 12000,
      min_ts: "2020-01-05T09:00:00Z",
      max_ts: "2026-06-30T22:00:00Z",
    },
    taxonomy: {
      broad_genres: ["Indie & Alternative", "Electronic"],
      overrides: { tag_to_broad: {}, artist_overrides: {}, ignored_tags: [] },
      artists: [],
    },
    enrichment: {
      running: false,
      status: "completed",
      stage: "done",
      processed: 26,
      total: 26,
      enriched_artists: 26,
      enriched_tracks: 90,
      message: "Demo ready",
      started_at: null,
      finished_at: null,
      dataset_id: 1,
      data_version: 1,
      cache: { total_artists: 26, tagged_artists: 26, artists_with_art: 26, enriched_tracks: 90 },
    },
    spotify_status: {
      client_id_configured: true,
      managed_by_server: true,
      redirect_uri: "http://127.0.0.1:8000/api/spotify/callback",
      required_scopes: [],
      connected: true,
      account: null,
      verify_error: null,
    },
    overview: { kpis: { total_streams: 12000 } } as unknown as DemoSnapshot["overview"],
    overview_12m: { kpis: { total_streams: 2400 } } as unknown as DemoSnapshot["overview"],
    rankings: {
      "artists:plays": { entity: "artists", metric: "plays", span_penalty: 0.5, total_candidates: 2, items: [] },
      "tracks:hours": { entity: "tracks", metric: "hours", span_penalty: 0.5, total_candidates: 3, items: [] },
    },
    genre_timelines: {
      "year:broad:hours": {
        granularity: "year",
        level: "broad",
        value_mode: "hours",
        series: ["Electronic"],
        timeline: [],
        summary: [],
        parent_genre: null,
        coverage: { classified_streams: 1, total_streams: 1, ratio: 1 },
      },
    },
    time_machine: {
      "track:year:hours": {
        entity: "track",
        granularity: "year",
        metric: "hours",
        total_periods: 0,
        periods: [],
      },
    },
    graphs: {
      "artist:transition:deliberate": {
        node_type: "artist",
        edge_mode: "transition",
        directed: true,
        intent_mode: "deliberate",
        nodes: [],
        edges: [],
        communities: [],
        available_years: [],
        stats: { node_count: 0, edge_count: 0, community_count: 0, needs_genre_enrichment: false },
      },
    },
    habits: {} as unknown as DemoSnapshot["habits"],
    home: {
      export: { effective_source: "export" } as unknown as DemoSnapshot["home"]["export"],
      live: { effective_source: "live" } as unknown as DemoSnapshot["home"]["live"],
    },
    recommendations: {
      export: {
        effective_source: "export",
        connected: true,
        engine: "Demo",
        fetched_at: "2026-07-01T12:00:00Z",
        from_cache: true,
        seed_offset: 0,
        allow_known_deep_cuts: false,
        saved_count: 0,
        dismissed_count: 0,
        current_top_genres: [],
        available_wildcard_genres: [],
        available_throwback_genres: [],
        shelves: {
          vibe: { id: "vibe", title: "On Your Vibe", subtitle: "", items: [recItem] },
          wildcard: { id: "wildcard", title: "Outside", subtitle: "", items: [] },
          throwback: { id: "throwback", title: "Throwback", subtitle: "", items: [] },
        },
        warnings: [],
      },
      live: {
        effective_source: "live",
        connected: true,
        engine: "Demo",
        fetched_at: "2026-07-01T12:00:00Z",
        from_cache: true,
        seed_offset: 0,
        allow_known_deep_cuts: false,
        saved_count: 0,
        dismissed_count: 0,
        current_top_genres: [],
        available_wildcard_genres: [],
        available_throwback_genres: [],
        shelves: {
          vibe: { id: "vibe", title: "On Your Vibe", subtitle: "", items: [recItem] },
          wildcard: { id: "wildcard", title: "Outside", subtitle: "", items: [] },
          throwback: { id: "throwback", title: "Throwback", subtitle: "", items: [] },
        },
        warnings: [],
      },
    },
    spotify_live: {
      overview: {
        short_term: { time_range: "short_term" } as unknown as DemoSnapshot["spotify_live"]["overview"]["short_term"],
        medium_term: { time_range: "medium_term" } as unknown as DemoSnapshot["spotify_live"]["overview"]["medium_term"],
        long_term: { time_range: "long_term" } as unknown as DemoSnapshot["spotify_live"]["overview"]["long_term"],
      },
      genres: {} as unknown as DemoSnapshot["spotify_live"]["genres"],
      graph: {} as unknown as DemoSnapshot["spotify_live"]["graph"],
      habits: {} as unknown as DemoSnapshot["spotify_live"]["habits"],
    },
    entities: {
      "artist:radiohead": {
        entity_type: "artist",
        key: "radiohead",
        title: "Radiohead",
        subtitle: "Indie & Alternative",
        image_url: null,
        release_year: null,
        primary_genre: "Indie & Alternative",
        broad_genres: ["Indie & Alternative"],
        raw_genres: ["art rock"],
        plays: 320,
        hours: 21.5,
        first_played: "2020-01-10",
        last_played: "2026-06-25",
        peak_month: "2024-06",
        peak_month_plays: 220,
        skip_rate: 0.08,
        shuffle_rate: 0.2,
        timeline_granularity: "month",
        timeline: [
          { bucket_key: "2021-01", year_month: "2021-01", label: "Jan 2021", short_label: "Jan 21", start_date: "2021-01-01", end_date: "2021-01-31", plays: 100, hours: 6.5 },
          { bucket_key: "2024-06", year_month: "2024-06", label: "Jun 2024", short_label: "Jun 24", start_date: "2024-06-01", end_date: "2024-06-30", plays: 220, hours: 15.0 },
        ],
        children_type: "track",
        top_children: [],
        neighbors: [],
      },
    },
    search_index: [
      { type: "artist", key: "radiohead", name: "Radiohead", subtitle: "Indie & Alternative", plays: 320, hours: 21.5, image_url: null },
      { type: "artist", key: "daft punk", name: "Daft Punk", subtitle: "Electronic", plays: 290, hours: 19.0, image_url: null },
    ],
  };
}

const BASE_FILTERS: GlobalFilters = {
  datasetId: 1,
  startDate: "2020-01-05",
  endDate: "2026-06-30",
  minSeconds: 30,
  includeSkipped: false,
  shuffleMode: "all",
  mediaTypes: ["music"],
  broadGenre: "",
};

test("demo transport resolves views, rankings variants, entity timeline slice, and search", async () => {
  const demo = createDemoTransport(makeMinimalSnapshot(), makeMemoryStorage());

  const ds = await demo.getDatasets();
  assert.equal(ds.datasets.length, 1);
  assert.equal(ds.datasets[0].name, "Demo Listener (2020–2026)");

  const fullOv = await demo.getOverview(BASE_FILTERS);
  assert.equal(fullOv.kpis.total_streams, 12000);
  const recentOv = await demo.getOverview({ ...BASE_FILTERS, startDate: "2025-07-01" });
  assert.equal(recentOv.kpis.total_streams, 2400);

  const trackRank = await demo.getRankings(BASE_FILTERS, { entity: "tracks", metric: "hours", spanPenalty: 0.5, minPlays: 3 });
  assert.equal(trackRank.entity, "tracks");
  assert.equal(trackRank.metric, "hours");

  const search = await demo.searchEntities(1, "rad");
  assert.equal(search.artists.length, 1);
  assert.equal(search.artists[0].name, "Radiohead");

  const slice = await demo.getEntityTimelineSlice(BASE_FILTERS, {
    entityType: "artist",
    key: "radiohead",
    sliceStart: "2024-01-01",
    sliceEnd: "2024-12-31",
  });
  assert.equal(slice.plays, 220);
  assert.equal(slice.hours, 15.0);
});

test("demo transport persists Saved Crate and dismissed recommendations in storage", async () => {
  const storage = makeMemoryStorage();
  const demo = createDemoTransport(makeMinimalSnapshot(), storage);

  const initial = await demo.getRecommendations({ source: "export" });
  const track = initial.shelves.vibe.items[0];
  assert.equal(track.is_saved, false);

  await demo.saveRecommendationFeedback(track, "saved");
  const saved = await demo.getSavedRecommendations();
  assert.equal(saved.items.length, 1);
  assert.equal(saved.items[0].item_key, track.item_key);

  const afterSave = await demo.getRecommendations({ source: "export" });
  assert.equal(afterSave.shelves.vibe.items[0].is_saved, true);

  await demo.saveRecommendationFeedback(track, "dismissed");
  const afterDismiss = await demo.getRecommendations({ source: "export" });
  assert.equal(afterDismiss.shelves.vibe.items.length, 0);

  await demo.clearDismissedRecommendations();
  const afterRestore = await demo.getRecommendations({ source: "export" });
  assert.equal(afterRestore.shelves.vibe.items.length, 1);
});

test("demo transport blocks mutating actions with clear read-only Demo Mode error", async () => {
  const demo = createDemoTransport(makeMinimalSnapshot(), makeMemoryStorage());
  await assert.rejects(() => demo.uploadDataset("My Export", []), /Demo Mode is read-only/i);
  await assert.rejects(() => demo.deleteDataset(1), /Demo Mode is read-only/i);
  await assert.rejects(() => demo.startSpotifyAuth("https://example.pages.dev"), /Demo Mode is read-only/i);
  await assert.rejects(() => demo.saveSettings(), /Demo Mode is read-only/i);
});
