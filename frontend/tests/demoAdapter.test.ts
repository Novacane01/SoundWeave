import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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

test("live Spotify graph switches nodeType and edgeMode and applies topN and minEdgeWeight filters", async () => {
  const snap = makeMinimalSnapshot();
  snap.spotify_live.graphs = {
    "artist:genre": {
      connected: true,
      node_type: "artist",
      edge_mode: "genre",
      nodes: [
        { id: "radiohead", label: "Radiohead", sublabel: "Indie", plays: 120, hours: 8, primary_genre: "Indie & Alternative", genres: ["art rock"], community: 0, degree: 1, first_year: 2020, last_year: 2026, peak_month: "2026-01", image_url: null },
      ],
      edges: [],
      communities: [{ id: 0, name: "Indie", size: 1, top_node: "Radiohead" }],
      available_years: [],
      stats: { node_count: 1, edge_count: 0, community_count: 1, needs_genre_enrichment: false },
    },
    "track:era": {
      connected: true,
      node_type: "track",
      edge_mode: "era",
      nodes: [
        { id: "a:::t1", label: "Track 1", sublabel: "Artist A", plays: 90, hours: 6, primary_genre: "Electronic", genres: ["house"], community: 0, degree: 2, first_year: 2025, last_year: 2026, peak_month: "2026-02", image_url: null },
        { id: "a:::t2", label: "Track 2", sublabel: "Artist A", plays: 60, hours: 4, primary_genre: "Electronic", genres: ["house"], community: 0, degree: 2, first_year: 2025, last_year: 2026, peak_month: "2026-02", image_url: null },
        { id: "b:::t3", label: "Track 3", sublabel: "Artist B", plays: 30, hours: 2, primary_genre: "Jazz", genres: ["modal jazz"], community: 1, degree: 1, first_year: 2025, last_year: 2026, peak_month: "2026-03", image_url: null },
      ],
      edges: [
        { source: "a:::t1", target: "a:::t2", weight: 0.72, raw_count: 72, context: "Peaked together" },
        { source: "a:::t1", target: "b:::t3", weight: 0.15, raw_count: 15, context: "Mild overlap" },
      ],
      communities: [
        { id: 0, name: "Electronic", size: 2, top_node: "Track 1" },
        { id: 1, name: "Jazz", size: 1, top_node: "Track 3" },
      ],
      available_years: [],
      stats: { node_count: 3, edge_count: 2, community_count: 2, needs_genre_enrichment: false },
    },
  };
  const demo = createDemoTransport(snap, makeMemoryStorage());

  const trackEra = await demo.getSpotifyLiveGraph({
    nodeType: "track",
    edgeMode: "era",
    topN: 2,
    minEdgeWeight: 0.3,
    sessionGapMinutes: 30,
  });
  assert.equal(trackEra.node_type, "track");
  assert.equal(trackEra.edge_mode, "era");
  assert.equal(trackEra.nodes.length, 2);
  assert.equal(trackEra.edges.length, 1);
  assert.equal(trackEra.stats.node_count, 2);
  assert.equal(trackEra.stats.edge_count, 1);
  assert.equal(trackEra.stats.community_count, 1);
});

test("live Spotify genres switches level, valueMode, parentGenre drilldown, and topN", async () => {
  const snap = makeMinimalSnapshot();
  snap.taxonomy.artists = [
    { artist_key: "daft punk", artist_name: "Daft Punk", primary_broad_genre: "Electronic", broad_genres: ["Electronic"], raw_genres: ["french house", "synthpop"], source: "open_catalog", plays: 300 },
    { artist_key: "radiohead", artist_name: "Radiohead", primary_broad_genre: "Indie & Alternative", broad_genres: ["Indie & Alternative"], raw_genres: ["art rock"], source: "open_catalog", plays: 320 },
  ];
  snap.spotify_live.genres_by_key = {
    "broad:share": {
      connected: true,
      level: "broad",
      parent_genre: null,
      value_mode: "share",
      series: ["Electronic", "Indie & Alternative"],
      timeline: [{ period: "Last 12 Months", Electronic: 50, "Indie & Alternative": 50 }],
      summary: [
        { genre: "Electronic", value: 100, share: 50, share_12m: 45, share_6m: 50, share_4w: 55, delta_4w_vs_12m: 10, artists: 1 },
        { genre: "Indie & Alternative", value: 100, share: 50, share_12m: 55, share_6m: 50, share_4w: 45, delta_4w_vs_12m: -10, artists: 1 },
      ],
      genre_of_the_moment: { genre: "Electronic", value: 100, share: 50, share_12m: 45, share_6m: 50, share_4w: 55, delta_4w_vs_12m: 10, artists: 1 },
      coverage: { classified_slots: 2, total_slots: 2, ratio: 1 },
    },
    "subgenre:score": {
      connected: true,
      level: "subgenre",
      parent_genre: null,
      value_mode: "score",
      series: ["french house", "art rock", "synthpop"],
      timeline: [
        { period: "Last 12 Months", "french house": 20, "art rock": 30, synthpop: 10 },
        { period: "Last 6 Months", "french house": 25, "art rock": 28, synthpop: 12 },
        { period: "Last 4 Weeks", "french house": 32, "art rock": 22, synthpop: 16 },
      ],
      summary: [
        { genre: "french house", value: 77, share: 40, share_12m: 33, share_6m: 38, share_4w: 46, delta_4w_vs_12m: 13, artists: 1 },
        { genre: "art rock", value: 80, share: 42, share_12m: 50, share_6m: 43, share_4w: 31, delta_4w_vs_12m: -19, artists: 1 },
        { genre: "synthpop", value: 38, share: 18, share_12m: 17, share_6m: 19, share_4w: 23, delta_4w_vs_12m: 6, artists: 1 },
      ],
      genre_of_the_moment: { genre: "french house", value: 77, share: 40, share_12m: 33, share_6m: 38, share_4w: 46, delta_4w_vs_12m: 13, artists: 1 },
      coverage: { classified_slots: 2, total_slots: 2, ratio: 1 },
    },
  };
  const demo = createDemoTransport(snap, makeMemoryStorage());

  const drilled = await demo.getSpotifyLiveGenres({
    level: "subgenre",
    parentGenre: "Electronic",
    topN: 2,
    valueMode: "score",
    includeUnclassified: false,
  });
  assert.equal(drilled.level, "subgenre");
  assert.equal(drilled.parent_genre, "Electronic");
  assert.equal(drilled.value_mode, "score");
  assert.deepEqual(drilled.series, ["french house", "synthpop"]);
  assert.equal(drilled.summary?.length, 2);
  assert.equal(drilled.genre_of_the_moment?.genre, "french house");
});

test("un-cached Entity Drawer items get deterministic, distinct seeded timelines, children, and neighbors", async () => {
  const snap = makeMinimalSnapshot();
  const demo = createDemoTransport(snap, makeMemoryStorage());

  const g1 = await demo.getEntityDetail(BASE_FILTERS, "genre", "shoegaze");
  const g1Again = await demo.getEntityDetail(BASE_FILTERS, "genre", "shoegaze");
  const g2 = await demo.getEntityDetail(BASE_FILTERS, "genre", "post-punk");
  const track = await demo.getEntityDetail(BASE_FILTERS, "track", "daft punk:::veridis quo");

  assert.ok(g1.timeline.length >= 12, "seeded genre timeline should have at least 12 buckets");
  assert.ok(g1.plays > 0 && g1.hours > 0);
  assert.ok(g1.peak_month && g1.peak_label && g1.peak_month_plays > 0);
  assert.ok(g1.top_children.length > 0, "seeded genre should include top artists");
  assert.ok(g1.neighbors.length > 0, "seeded entity should include neighbors");
  assert.ok(
    g1.neighbors.every((nb) => Number.isInteger(nb.weight) && nb.weight >= 1),
    "seeded neighbor weights should be positive integers matching 'N links' UI"
  );
  assert.ok(
    g1.neighbors.every((nb) => snap.search_index.some((s) => s.type === "artist" && s.key === nb.key)),
    "seeded non-track neighbors should resolve to artist entities"
  );
  assert.deepEqual(g1.timeline, g1Again.timeline, "seeded timeline must be deterministic");
  assert.notDeepEqual(
    g1.timeline.map((b) => b.plays),
    g2.timeline.map((b) => b.plays),
    "different un-cached entities should get distinct timelines"
  );

  assert.equal(track.title, "Veridis Quo");
  assert.equal(track.subtitle, "Daft Punk");
  assert.ok(track.timeline.length >= 12);
  assert.ok(track.plays > 0);
});

test("Timeline Slice returns empty top_children when slice has zero plays", async () => {
  const snap = makeMinimalSnapshot();
  snap.entities["artist:radiohead"].top_children = [
    { key: "radiohead:::reckoner", name: "Reckoner", plays: 90, hours: 6.1 },
    { key: "radiohead:::nude", name: "Nude", plays: 60, hours: 4.0 },
  ];
  const demo = createDemoTransport(snap, makeMemoryStorage());

  const emptySlice = await demo.getEntityTimelineSlice(BASE_FILTERS, {
    entityType: "artist",
    key: "radiohead",
    sliceStart: "2019-01-01",
    sliceEnd: "2019-12-31",
  });
  assert.equal(emptySlice.plays, 0);
  assert.equal(emptySlice.hours, 0);
  assert.deepEqual(emptySlice.top_children, []);
});

test("static graph honors intentMode, sliders, and year scrubber overrides", async () => {
  const snap = makeMinimalSnapshot();
  snap.graphs["artist:transition:deliberate"] = {
    node_type: "artist",
    edge_mode: "transition",
    directed: true,
    intent_mode: "deliberate",
    nodes: [
      { id: "radiohead", label: "Radiohead", sublabel: "Indie", plays: 320, hours: 21, primary_genre: "Indie & Alternative", genres: ["art rock"], community: 0, degree: 1, first_year: 2020, last_year: 2026, peak_month: "2024-06", image_url: null },
      { id: "portishead", label: "Portishead", sublabel: "Electronic", plays: 80, hours: 6, primary_genre: "Electronic", genres: ["trip hop"], community: 0, degree: 1, first_year: 2020, last_year: 2022, peak_month: "2021-04", image_url: null },
      { id: "sade", label: "Sade", sublabel: "R&B", plays: 40, hours: 3, primary_genre: "R&B & Soul", genres: ["soul"], community: 1, degree: 0, first_year: 2024, last_year: 2026, peak_month: "2025-05", image_url: null },
    ],
    edges: [
      { source: "radiohead", target: "portishead", weight: 0.65, raw_count: 14, context: "14 deliberate" },
    ],
    communities: [
      { id: 0, name: "Indie", size: 2, top_node: "Radiohead" },
      { id: 1, name: "R&B", size: 1, top_node: "Sade" },
    ],
    available_years: [2020, 2021, 2022, 2023, 2024, 2025, 2026],
    stats: { node_count: 3, edge_count: 1, community_count: 2, needs_genre_enrichment: false },
  };
  snap.graphs["artist:transition:non_shuffle"] = {
    ...snap.graphs["artist:transition:deliberate"],
    intent_mode: "non_shuffle",
    edges: [
      { source: "radiohead", target: "portishead", weight: 0.85, raw_count: 22, context: "22 non-shuffle" },
    ],
  };

  const demo = createDemoTransport(snap, makeMemoryStorage());

  const nonShuffle = await demo.getGraph(BASE_FILTERS, {
    nodeType: "artist",
    edgeMode: "transition",
    intentMode: "non_shuffle",
    topN: 75,
    minPlays: 50,
    minEdgeWeight: 0.1,
    sessionGapMinutes: 30,
  });
  assert.equal(nonShuffle.intent_mode, "non_shuffle");
  assert.equal(nonShuffle.edges[0].raw_count, 22);
  assert.equal(nonShuffle.nodes.length, 2, "minPlays=50 should exclude Sade (40 plays)");

  const year2021 = await demo.getGraph(BASE_FILTERS, {
    nodeType: "artist",
    edgeMode: "transition",
    intentMode: "deliberate",
    topN: 75,
    minPlays: 2,
    minEdgeWeight: 0.1,
    sessionGapMinutes: 30,
    overrideStartDate: "2021-01-01",
    overrideEndDate: "2021-12-31",
  });
  assert.deepEqual(
    year2021.nodes.map((n) => n.id).sort(),
    ["portishead", "radiohead"],
    "2021 year scrubber should exclude Sade (first_year 2024)"
  );
});

test("rankings honors minPlays and limit", async () => {
  const snap = makeMinimalSnapshot();
  snap.rankings["artists:plays"] = {
    entity: "artists",
    metric: "plays",
    span_penalty: 0.5,
    total_candidates: 3,
    items: [
      { rank: 1, key: "radiohead", name: "Radiohead", subtitle: "Indie", plays: 320, hours: 21, score: 320, span_days: 2000, active_months: 60, unique_tracks: 9, skip_rate: 0.08, shuffle_rate: 0.2, first_played: "2020-01-01", last_played: "2026-06-01", primary_genre: "Indie & Alternative", raw_genres: [], image_url: null, release_year: null },
      { rank: 2, key: "daft punk", name: "Daft Punk", subtitle: "Electronic", plays: 150, hours: 10, score: 150, span_days: 1500, active_months: 40, unique_tracks: 7, skip_rate: 0.09, shuffle_rate: 0.2, first_played: "2021-01-01", last_played: "2025-06-01", primary_genre: "Electronic", raw_genres: [], image_url: null, release_year: null },
      { rank: 3, key: "sade", name: "Sade", subtitle: "R&B", plays: 25, hours: 2, score: 25, span_days: 800, active_months: 20, unique_tracks: 3, skip_rate: 0.05, shuffle_rate: 0.2, first_played: "2023-01-01", last_played: "2026-06-01", primary_genre: "R&B & Soul", raw_genres: [], image_url: null, release_year: null },
    ],
  };
  const demo = createDemoTransport(snap, makeMemoryStorage());

  const res = await demo.getRankings(BASE_FILTERS, {
    entity: "artists",
    metric: "plays",
    spanPenalty: 0.5,
    minPlays: 100,
    limit: 1,
  });
  assert.equal(res.items.length, 1);
  assert.equal(res.items[0].key, "radiohead");
  assert.equal(res.total_candidates, 2);
});

test("recommendations honors allowKnownDeepCuts, wildcardGenre, throwbackGenre, and seedOffset", async () => {
  const snap = makeMinimalSnapshot();
  const baseVibe = snap.recommendations.export.shelves.vibe.items[0];
  snap.recommendations.export.shelves.vibe.items = [
    baseVibe,
    { ...baseVibe, item_key: "track:thundercat:them changes", title: "Them Changes", subtitle: "Thundercat" },
    { ...baseVibe, item_key: "track:radiohead:nude", title: "Nude", subtitle: "Radiohead", novelty: "deep_cut", novelty_label: "Deep cut" },
  ];
  snap.recommendations.export.shelves.wildcard.active_genre = "Latin & World";
  snap.recommendations.export.shelves.wildcard.items = [
    { ...baseVibe, item_key: "track:fela:zombie", title: "Zombie", genre: "Latin & World", shelf: "wildcard" },
    { ...baseVibe, item_key: "track:bbking:thrill", title: "The Thrill Is Gone", genre: "Blues & Reggae", shelf: "wildcard" },
  ];
  snap.recommendations.export.shelves.throwback.active_genre = "Punk & Post-Punk";
  snap.recommendations.export.shelves.throwback.items = [
    { ...baseVibe, item_key: "track:tv:marquee", title: "Marquee Moon", genre: "Punk & Post-Punk", shelf: "throwback" },
    { ...baseVibe, item_key: "track:strokes:someday", title: "Someday", genre: "Rock", shelf: "throwback" },
  ];
  const demo = createDemoTransport(snap, makeMemoryStorage());

  const defaultRecs = await demo.getRecommendations({ source: "export", allowKnownDeepCuts: false, seedOffset: 0 });
  assert.equal(
    defaultRecs.shelves.vibe.items.some((i) => i.novelty === "deep_cut"),
    false,
    "deep cuts should be filtered out when allowKnownDeepCuts is false"
  );
  assert.deepEqual(
    defaultRecs.shelves.wildcard.items.map((i) => i.genre),
    ["Latin & World"],
    "default mount should filter wildcard shelf to its active_genre"
  );
  assert.deepEqual(
    defaultRecs.shelves.throwback.items.map((i) => i.genre),
    ["Punk & Post-Punk"],
    "default mount should filter throwback shelf to its active_genre"
  );

  const customRecs = await demo.getRecommendations({
    source: "export",
    allowKnownDeepCuts: true,
    wildcardGenre: "Blues & Reggae",
    throwbackGenre: "Rock",
    seedOffset: 1,
  });
  assert.equal(customRecs.allow_known_deep_cuts, true);
  assert.equal(customRecs.seed_offset, 1);
  assert.equal(customRecs.shelves.vibe.items.some((i) => i.novelty === "deep_cut"), true);
  assert.notEqual(
    customRecs.shelves.vibe.items[0].item_key,
    defaultRecs.shelves.vibe.items[0].item_key,
    "seedOffset should rotate shelf ordering"
  );
  assert.equal(customRecs.shelves.wildcard.active_genre, "Blues & Reggae");
  assert.deepEqual(
    customRecs.shelves.wildcard.items.map((i) => i.genre),
    ["Blues & Reggae"]
  );
  assert.equal(customRecs.shelves.throwback.active_genre, "Rock");
  assert.deepEqual(
    customRecs.shelves.throwback.items.map((i) => i.genre),
    ["Rock"]
  );
});

test("committed snapshot.json satisfies all Demo Mode views and interactions end-to-end", async () => {
  const snapshotPath = new URL("../public/demo/snapshot.json", import.meta.url);
  const realSnapshot = JSON.parse(readFileSync(snapshotPath, "utf-8")) as DemoSnapshot;
  const demo = createDemoTransport(realSnapshot, makeMemoryStorage());

  // 1. Live Spotify Habits has every card populated
  const liveHabits = await demo.getSpotifyLiveHabits();
  assert.equal(liveHabits.connected, true);
  assert.ok((liveHabits.recent_plays_archived ?? 0) > 0);
  assert.ok((liveHabits.heatmap?.length ?? 0) > 0);
  assert.ok((liveHabits.sessions?.total_sessions ?? 0) > 0);
  assert.ok((liveHabits.sessions?.histogram?.length ?? 0) >= 4);
  assert.equal(liveHabits.window_turnover?.length, 3);
  assert.ok((liveHabits.rising_obsessions?.length ?? 0) >= 5);
  assert.ok((liveHabits.cooling_staples?.length ?? 0) >= 4);
  assert.ok((liveHabits.track_length?.avg_seconds ?? 0) > 100);
  assert.ok((liveHabits.track_length?.distribution?.length ?? 0) === 5);
  assert.ok((liveHabits.saved_library?.total_fetched ?? 0) > 0);
  assert.ok((liveHabits.saved_library?.recent_tracks?.length ?? 0) >= 6);

  // 2. Live Spotify Overview has percentage genres, decades.tracks, popularity_buckets, recently_played
  for (const range of ["short_term", "medium_term", "long_term"] as const) {
    const ov = await demo.getSpotifyLiveOverview(range);
    assert.ok((ov.broad_genres?.[0]?.share ?? 0) > 1);
    assert.ok((ov.decades?.length ?? 0) > 0);
    assert.ok(ov.decades!.every((d) => d.tracks > 0));
    assert.ok((ov.popularity_buckets?.length ?? 0) === 5);
    assert.ok((ov.recently_played?.length ?? 0) > 0);
  }

  // 3. Live Relationship Graph switches across all 6 nodeType x edgeMode combinations and every node inspects cleanly
  const seenNodeSets = new Map<string, string>();
  for (const nodeType of ["artist", "track", "genre"] as const) {
    for (const edgeMode of ["genre", "era"] as const) {
      const g = await demo.getSpotifyLiveGraph({
        nodeType,
        edgeMode,
        topN: 75,
        minEdgeWeight: 0.14,
        sessionGapMinutes: 30,
      });
      assert.equal(g.node_type, nodeType);
      assert.equal(g.edge_mode, edgeMode);
      assert.ok(g.nodes.length > 0, `live graph ${nodeType}:${edgeMode} should have nodes`);
      assert.ok(g.edges.length > 0, `live graph ${nodeType}:${edgeMode} should have edges`);
      seenNodeSets.set(`${nodeType}:${edgeMode}`, g.nodes.map((n) => n.id).sort().join(","));

      // Inspect first and last node in each graph to guarantee Entity Drawer always has a timeline
      for (const sampleNode of [g.nodes[0], g.nodes[g.nodes.length - 1]]) {
        const detail = await demo.getEntityDetail(BASE_FILTERS, nodeType, sampleNode.id);
        assert.ok(
          detail.timeline.length > 0,
          `Entity Drawer timeline missing for ${nodeType}:${sampleNode.id}`
        );
      }
    }
  }
  assert.notEqual(seenNodeSets.get("artist:genre"), seenNodeSets.get("track:genre"));
  assert.notEqual(seenNodeSets.get("artist:genre"), seenNodeSets.get("genre:genre"));

  // 4. Live & Static Genres drill down cleanly for EVERY broad genre in the snapshot
  const liveBroad = await demo.getSpotifyLiveGenres({
    level: "broad",
    topN: 12,
    valueMode: "share",
    includeUnclassified: false,
  });
  assert.ok((liveBroad.series?.length ?? 0) > 0);
  assert.ok(liveBroad.genre_of_the_moment);
  for (const broadGenre of liveBroad.series!) {
    const liveDrilled = await demo.getSpotifyLiveGenres({
      level: "subgenre",
      parentGenre: broadGenre,
      topN: 10,
      valueMode: "score",
      includeUnclassified: false,
    });
    assert.equal(liveDrilled.level, "subgenre");
    assert.equal(liveDrilled.parent_genre, broadGenre);
    assert.ok(
      (liveDrilled.series?.length ?? 0) > 0,
      `Live subgenre drill-down for ${broadGenre} should not be empty`
    );

    const staticDrilled = await demo.getGenreTimeline(BASE_FILTERS, {
      granularity: "quarter",
      level: "subgenre",
      parentGenre: broadGenre,
      topN: 10,
      valueMode: "hours",
      includeUnclassified: false,
    });
    assert.equal(staticDrilled.parent_genre, broadGenre);
    assert.ok(
      staticDrilled.series.length > 0,
      `Static subgenre drill-down for ${broadGenre} should not be empty`
    );
  }

  // 4b. Albums plays_per_track and Recommendations initial active_genre work cleanly
  const albumPpt = await demo.getRankings(BASE_FILTERS, {
    entity: "albums",
    metric: "plays_per_track",
    spanPenalty: 0.5,
    minPlays: 1,
    limit: 10,
  });
  assert.equal(albumPpt.metric, "plays_per_track");
  assert.ok(albumPpt.items.length > 0);

  const initRecs = await demo.getRecommendations({ source: "export" });
  assert.ok(initRecs.shelves.wildcard.items.length > 0);
  assert.ok(
    initRecs.shelves.wildcard.items.every((i) => i.genre === initRecs.shelves.wildcard.active_genre),
    "initial wildcard shelf items must match active_genre"
  );
  assert.ok(initRecs.shelves.throwback.items.length > 0);
  assert.ok(
    initRecs.shelves.throwback.items.every((i) => i.genre === initRecs.shelves.throwback.active_genre),
    "initial throwback shelf items must match active_genre"
  );

  // 4c. Live vs Export differ in Home/Recent and Recommendations, deep cuts surface in top 8, and Forgotten Favorites is non-empty
  const liveRecs = await demo.getRecommendations({ source: "live" });
  assert.notEqual(
    initRecs.shelves.vibe.items[0].item_key,
    liveRecs.shelves.vibe.items[0].item_key,
    "Live and Export recommendations should differ"
  );
  const deepCutRecs = await demo.getRecommendations({ source: "export", allowKnownDeepCuts: true });
  assert.ok(
    deepCutRecs.shelves.vibe.items.slice(0, 8).some((i) => i.novelty === "deep_cut"),
    "allowing deep cuts should surface deep_cut items in the top 8 visible slots"
  );
  const homeExport = await demo.getHomeRecent({ source: "export" });
  const homeLive = await demo.getHomeRecent({ source: "live" });
  assert.notEqual(
    homeExport.recent_plays[0]?.played_at,
    homeLive.recent_plays[0]?.played_at,
    "Home Static Export and Live Recent should show different recent plays"
  );
  const staticHabits = await demo.getHabits(BASE_FILTERS);
  assert.ok(
    staticHabits.forgotten_favorites.length >= 5,
    "Habits Forgotten Favorites should be populated in Demo Mode"
  );

  // 5. Time Machine resolves all 18 combos
  for (const entity of ["track", "artist", "genre"] as const) {
    for (const granularity of ["year", "quarter", "month"] as const) {
      for (const metric of ["hours", "plays"] as const) {
        const tm = await demo.getTimeMachine(1, { entity, granularity, metric });
        assert.equal(tm.entity, entity);
        assert.equal(tm.granularity, granularity);
        assert.equal(tm.metric, metric);
        assert.ok(tm.periods.length > 0);
      }
    }
  }

  // 6. Two switchable demo datasets (Demo Listener 1 & Demo Listener 2) lazily load and return distinct data
  const dsList = await demo.getDatasets();
  assert.equal(dsList.datasets.length, 2, "Demo Mode should expose 2 switchable demo datasets");
  assert.equal(dsList.datasets[0].id, 1);
  assert.equal(dsList.datasets[1].id, 2);

  const snapshot2Path = new URL("../public/demo/snapshot-2.json", import.meta.url);
  const realSnapshot2 = JSON.parse(readFileSync(snapshot2Path, "utf-8")) as DemoSnapshot;
  let loadCalls = 0;
  const multiDemo = createDemoTransport(realSnapshot, makeMemoryStorage(), async (id, url) => {
    loadCalls += 1;
    assert.equal(id, 2);
    assert.equal(url, "/demo/snapshot-2.json");
    return realSnapshot2;
  });

  const ov1 = await multiDemo.getOverview({ ...BASE_FILTERS, datasetId: 1 });
  assert.equal(loadCalls, 0, "dataset 1 should not trigger lazy load of dataset 2");
  const ov2 = await multiDemo.getOverview({ ...BASE_FILTERS, datasetId: 2 });
  assert.equal(loadCalls, 1, "switching to dataset 2 should lazily load snapshot-2.json once");
  await multiDemo.getHabits({ ...BASE_FILTERS, datasetId: 2 });
  assert.equal(loadCalls, 1, "subsequent dataset 2 calls should reuse cached snapshot");
  assert.notEqual(
    ov1.kpis.total_streams,
    ov2.kpis.total_streams,
    "Demo Listener 1 and Demo Listener 2 should have distinct overview KPIs"
  );
  const r1 = await multiDemo.getRankings({ ...BASE_FILTERS, datasetId: 1 }, { entity: "artists", metric: "plays", spanPenalty: 0.5, minPlays: 1, limit: 5 });
  const r2 = await multiDemo.getRankings({ ...BASE_FILTERS, datasetId: 2 }, { entity: "artists", metric: "plays", spanPenalty: 0.5, minPlays: 1, limit: 5 });
  assert.notDeepEqual(
    r1.items.map((i) => i.key),
    r2.items.map((i) => i.key),
    "Demo Listener 1 and Demo Listener 2 should have distinct top artists"
  );
});
