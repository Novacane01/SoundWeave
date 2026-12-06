import test from "node:test";
import assert from "node:assert/strict";
import {
  buildPaletteSections,
  filterLiveEntities,
  mergeEntitySearchResults,
  type PaletteActionDef,
  type PaletteViewDef,
} from "../src/components/commandPaletteModel.ts";

const VIEWS: PaletteViewDef[] = [
  { id: "home", label: "Home / Recent", group: "Listening", keywords: ["recent", "now playing"] },
  { id: "recommendations", label: "Recommendations", group: "Listening", keywords: ["discover", "crate"] },
  { id: "time_machine", label: "Time Machine", group: "Listening", keywords: ["era", "timeline"] },
  { id: "overview", label: "Rankings & Stats", group: "Analytics", keywords: ["top", "stats"] },
  { id: "genres", label: "Genre Evolution", group: "Analytics", keywords: ["taxonomy"] },
  { id: "graph", label: "Relationship Graph Lab", group: "Analytics", keywords: ["transitions", "network"] },
  { id: "habits", label: "Habits & Behavior", group: "Analytics", keywords: ["heatmap", "skips"] },
  { id: "datasets", label: "Datasets & Spotify", group: "Workspace", keywords: ["import", "oauth"] },
  { id: "help", label: "Help Me", group: "Workspace", keywords: ["guide", "docs"] },
];

const ACTIONS: PaletteActionDef[] = [
  { id: "scope-export", label: "Switch to All-Time Export", subtitle: "Syncs Analytics and Listening tabs", keywords: ["scope", "static"] },
  { id: "scope-live", label: "Switch to Last 12 Months", subtitle: "Live Spotify snapshot", keywords: ["scope", "live"] },
  { id: "reset-filters", label: "Reset global filters", subtitle: "Restore dataset date bounds and defaults", keywords: ["clear"] },
  { id: "refresh-data", label: "Refresh data", subtitle: "Clear cache and reload views", keywords: ["reload", "cache"] },
];

test("empty query shows all 9 views and global actions grouped cleanly", () => {
  const sections = buildPaletteSections({
    query: "",
    category: "all",
    views: VIEWS,
    actions: ACTIONS,
    entities: { artists: [], tracks: [], albums: [], genres: [] },
  });

  assert.deepEqual(
    sections.map((s) => s.id),
    ["views", "actions"]
  );
  assert.equal(sections[0].items.length, 9);
  assert.equal(sections[1].items.length, 4);
});

test("live-first entity merging deduplicates export matches and tags live-only entities", () => {
  const liveMatches = filterLiveEntities(
    {
      top_artists: [
        {
          id: "sp_a1",
          name: "Crumb",
          genres: ["psychedelic pop"],
          primary_genre: "Indie & Alternative",
          popularity: 64,
          followers: 1000,
          image_url: "https://img/crumb.jpg",
          spotify_url: "https://open.spotify.com/artist/crumb",
          entity_key: "crumb",
        },
        {
          id: "sp_a2",
          name: "Crumb Collective",
          genres: ["indie"],
          primary_genre: "Indie & Alternative",
          popularity: 40,
          followers: 200,
          image_url: "https://img/cc.jpg",
          spotify_url: "https://open.spotify.com/artist/cc",
          entity_key: "crumb collective",
          in_static_dataset: false,
          static_plays: 0,
        },
      ],
      top_tracks: [
        {
          id: "sp_t1",
          name: "Crumb Song",
          artist_name: "New Band",
          album_name: "New EP",
          duration_ms: 200000,
          popularity: 50,
          image_url: "https://img/t1.jpg",
          spotify_url: "https://open.spotify.com/track/t1",
          entity_key: null,
        },
      ],
      top_albums: [],
      recently_played: [],
      broad_genres: [],
    },
    "crumb",
    6
  );

  const merged = mergeEntitySearchResults(
    liveMatches,
    {
      query: "crumb",
      artists: [
        { type: "artist", key: "crumb", name: "Crumb", subtitle: "Indie & Alternative", plays: 120, hours: 6.4, image_url: "/api/artwork/crumb" },
        { type: "artist", key: "crumbly", name: "Crumbly", subtitle: "Rock", plays: 18, hours: 1.0, image_url: null },
      ],
      tracks: [],
      albums: [],
      genres: [],
    },
    6
  );

  // Crumb (in Live AND Export) appears once, carries export plays + not liveOnly
  // Crumb Collective (Live only, entity_key=null) keeps liveOnly=true and spotifyUrl
  // Crumbly (Export only) is appended after Live items
  assert.deepEqual(
    merged.artists.map((a) => ({ name: a.name, liveOnly: Boolean(a.liveOnly), plays: a.plays })),
    [
      { name: "Crumb", liveOnly: false, plays: 120 },
      { name: "Crumb Collective", liveOnly: true, plays: 0 },
      { name: "Crumbly", liveOnly: false, plays: 18 },
    ]
  );
  assert.equal(merged.artists[1].liveFallback?.spotifyUrl, "https://open.spotify.com/artist/cc");
  assert.equal(merged.tracks.length, 1);
  assert.equal(merged.tracks[0].liveOnly, true);
});

test("category filter chips narrow sections cleanly and keyword matching ranks prefix hits first", () => {
  const sections = buildPaletteSections({
    query: "trans",
    category: "all",
    views: VIEWS,
    actions: ACTIONS,
    entities: {
      artists: [
        { type: "artist", key: "transviolet", name: "Transviolet", subtitle: "Pop", plays: 15, hours: 0.8, image_url: null },
      ],
      tracks: [],
      albums: [],
      genres: [],
    },
  });

  assert.deepEqual(
    sections.map((s) => s.id),
    ["views", "artists"]
  );
  assert.equal(sections[0].items[0].label, "Relationship Graph Lab");

  const artistsOnly = buildPaletteSections({
    query: "trans",
    category: "artist",
    views: VIEWS,
    actions: ACTIONS,
    entities: {
      artists: [
        { type: "artist", key: "transviolet", name: "Transviolet", subtitle: "Pop", plays: 15, hours: 0.8, image_url: null },
      ],
      tracks: [],
      albums: [],
      genres: [],
    },
  });
  assert.deepEqual(
    artistsOnly.map((s) => s.id),
    ["artists"]
  );
});
