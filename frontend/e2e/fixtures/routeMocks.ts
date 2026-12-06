import type { Page, Route } from "@playwright/test";
import {
  MOCK_CACHE_STATUS,
  MOCK_DATASETS,
  MOCK_ENRICHMENT,
  MOCK_GENRE_TIMELINE_LIVE,
  MOCK_GENRE_TIMELINE_STATIC,
  MOCK_GRAPH_LIVE,
  MOCK_GRAPH_STATIC,
  MOCK_HABITS_LIVE,
  MOCK_HABITS_STATIC,
  MOCK_HOME_EXPORT,
  MOCK_HOME_LIVE,
  MOCK_LIVE_OVERVIEW,
  MOCK_OVERVIEW_STATIC,
  MOCK_RANKINGS_ARTISTS,
  MOCK_RECOMMENDATIONS,
  MOCK_SAVED_RECS,
  MOCK_SETTINGS,
  MOCK_SPOTIFY_STATUS_CONNECTED,
  MOCK_TAXONOMY,
  MOCK_TIME_MACHINE,
  makeArtworkSvg,
  makeEntityDetail,
  makeEntityExternalInfo,
  makeEntityTimelineSlice,
  makeGraphAudioPreview,
} from "./mockData";

/**
 * Generates a tiny valid silent 1-second 8kHz mono PCM WAV buffer so <audio>
 * elements can load and play offline without triggering media network errors.
 */
function createSilentWavBuffer(): Buffer {
  const sampleRate = 8000;
  const numSamples = sampleRate; // 1s
  const dataSize = numSamples;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16); // PCM chunk size
  buf.writeUInt16LE(1, 20); // PCM format
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate, 28);
  buf.writeUInt16LE(1, 32);
  buf.writeUInt16LE(8, 34); // 8-bit unsigned
  buf.write("data", 36);
  buf.writeUInt32LE(dataSize, 40);
  buf.fill(128, 44); // silence for 8-bit PCM
  return buf;
}

const SILENT_WAV = createSilentWavBuffer();

async function fulfillJson(route: Route, body: unknown, status = 200): Promise<void> {
  await route.fulfill({
    status,
    contentType: "application/json; charset=utf-8",
    headers: { "X-Data-Version": "1" },
    body: JSON.stringify(body),
  });
}

export interface OfflineFixtureOptions {
  spotifyConnected?: boolean;
}

/**
 * Installs deterministic, self-contained offline mocks for every SoundWeave API
 * endpoint, external Google Fonts stylesheets, and media/audio assets.
 */
export async function installOfflineFixtures(
  page: Page,
  options: OfflineFixtureOptions = {}
): Promise<void> {
  const spotifyConnected = options.spotifyConnected ?? true;
  const savedRecs = [...MOCK_SAVED_RECS];

  // Block/stub external Google Fonts so tests run 100% offline with zero network errors
  await page.route("https://fonts.googleapis.com/**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "text/css; charset=utf-8",
      body: "/* offline font stub */",
    });
  });

  await page.route("https://fonts.gstatic.com/**", async (route) => {
    await route.fulfill({ status: 200, contentType: "font/woff2", body: Buffer.alloc(0) });
  });

  // Stub any accidental external image requests with a local SVG
  await page.route(/^https:\/\/(i\.scdn\.co|mosaic\.scdn\.co|e-cdns-images\.dzcdn\.net)\/.*/, async (route) => {
    const svg = decodeURIComponent(
      makeArtworkSvg("SoundWeave", "#1e293b", "#0f172a").replace("data:image/svg+xml;charset=utf-8,", "")
    );
    await route.fulfill({ status: 200, contentType: "image/svg+xml", body: svg });
  });

  // Local mock Audio Preview WAV
  await page.route("**/api/mock-audio/**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "audio/wav",
      body: SILENT_WAV,
    });
  });

  // Intercept all SoundWeave /api/* calls
  await page.route("**/api/**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const pathname = url.pathname;
    const method = req.method();

    if (pathname.startsWith("/api/mock-audio/")) {
      await route.fulfill({ status: 200, contentType: "audio/wav", body: SILENT_WAV });
      return;
    }

    if (pathname === "/api/datasets" && method === "GET") {
      await fulfillJson(route, { datasets: MOCK_DATASETS, data_version: 1 });
      return;
    }

    if (pathname === "/api/cache/status" || pathname === "/api/cache/refresh") {
      await fulfillJson(route, MOCK_CACHE_STATUS);
      return;
    }

    if (pathname === "/api/enrichment/status") {
      await fulfillJson(route, MOCK_ENRICHMENT);
      return;
    }

    if (pathname === "/api/settings") {
      await fulfillJson(route, { settings: MOCK_SETTINGS });
      return;
    }

    if (pathname === "/api/genres/taxonomy") {
      await fulfillJson(route, MOCK_TAXONOMY);
      return;
    }

    if (pathname === "/api/spotify/status") {
      await fulfillJson(
        route,
        spotifyConnected
          ? MOCK_SPOTIFY_STATUS_CONNECTED
          : { ...MOCK_SPOTIFY_STATUS_CONNECTED, connected: false, account: null }
      );
      return;
    }

    if (pathname === "/api/listening/home") {
      const source = url.searchParams.get("source") || "auto";
      const useExport = source === "export" || !spotifyConnected;
      await fulfillJson(route, useExport ? MOCK_HOME_EXPORT : MOCK_HOME_LIVE);
      return;
    }

    if (pathname === "/api/recommendations") {
      const source = url.searchParams.get("source") || "auto";
      const useExport = source === "export" || !spotifyConnected;
      await fulfillJson(route, {
        ...MOCK_RECOMMENDATIONS,
        effective_source: useExport ? "export" : "live",
        connected: spotifyConnected,
        saved_count: savedRecs.length,
      });
      return;
    }

    if (pathname === "/api/recommendations/saved") {
      await fulfillJson(route, { items: savedRecs });
      return;
    }

    if (pathname === "/api/recommendations/feedback" && method === "POST") {
      const body = req.postDataJSON() as Record<string, unknown>;
      await fulfillJson(route, {
        item_key: String(body?.item_key || "mock"),
        action: String(body?.action || "saved"),
        created_at: new Date().toISOString(),
      });
      return;
    }

    if (pathname.startsWith("/api/recommendations/feedback/") && method === "DELETE") {
      await fulfillJson(route, { item_key: pathname.split("/").pop() || "", deleted: true });
      return;
    }

    if (pathname === "/api/analytics/time-machine") {
      const entity = (url.searchParams.get("entity") || "track") as "track" | "artist" | "genre";
      const granularity = (url.searchParams.get("granularity") || "year") as "month" | "quarter" | "year";
      const metric = (url.searchParams.get("metric") || "hours") as "hours" | "plays";
      await fulfillJson(route, {
        ...MOCK_TIME_MACHINE,
        entity,
        granularity,
        metric,
      });
      return;
    }

    if (pathname === "/api/analytics/overview") {
      await fulfillJson(route, MOCK_OVERVIEW_STATIC);
      return;
    }

    if (pathname === "/api/analytics/rankings") {
      const entity = (url.searchParams.get("entity") || "artists") as "tracks" | "artists" | "albums";
      const metric = url.searchParams.get("metric") || "hours";
      await fulfillJson(route, { ...MOCK_RANKINGS_ARTISTS, entity, metric });
      return;
    }

    if (pathname === "/api/analytics/genre-timeline") {
      const granularity = (url.searchParams.get("granularity") || "quarter") as "month" | "quarter" | "year";
      const valueMode = (url.searchParams.get("value_mode") || "hours") as "hours" | "plays" | "share";
      await fulfillJson(route, { ...MOCK_GENRE_TIMELINE_STATIC, granularity, value_mode: valueMode });
      return;
    }

    if (pathname === "/api/analytics/graph") {
      const nodeType = (url.searchParams.get("node_type") || "artist") as "artist" | "track" | "genre";
      const rawMode = url.searchParams.get("edge_mode") || "genre";
      const edgeMode = (rawMode === "session" ? "transition" : rawMode) as "genre" | "transition" | "era";
      const intentMode = (url.searchParams.get("intent_mode") || "deliberate") as "deliberate" | "non_shuffle";
      const isTransition = edgeMode === "transition";
      await fulfillJson(route, {
        ...MOCK_GRAPH_STATIC,
        node_type: nodeType,
        edge_mode: edgeMode,
        directed: isTransition,
        intent_mode: isTransition ? intentMode : null,
        edges: isTransition
          ? MOCK_GRAPH_STATIC.edges.map((e, idx) => ({
              ...e,
              share_pct: 25 + (idx % 3) * 12,
              lift: 2.1,
              context: `${e.raw_count}× · ${25 + (idx % 3) * 12}% of switches`,
            }))
          : MOCK_GRAPH_STATIC.edges,
        stats: {
          ...MOCK_GRAPH_STATIC.stats,
          shuffle_filter_overridden: isTransition && url.searchParams.get("shuffle_mode") === "shuffle_only",
          total_transitions: isTransition ? 42 : 0,
        },
      });
      return;
    }

    if (pathname === "/api/analytics/search") {
      const q = (url.searchParams.get("q") || "").trim().toLowerCase();
      const entityType = url.searchParams.get("entity_type") || "all";
      const wantAll = entityType === "all";
      const artists =
        q && (wantAll || entityType === "artist")
          ? MOCK_GRAPH_STATIC.nodes
              .filter((n) => n.label.toLowerCase().includes(q))
              .slice(0, 5)
              .map((n) => ({
                type: "artist" as const,
                key: n.id,
                name: n.label,
                subtitle: n.primary_genre,
                plays: n.plays,
                hours: n.hours,
                image_url: n.image_url,
              }))
          : [];
      const tracks =
        q && (wantAll || entityType === "track")
          ? MOCK_OVERVIEW_STATIC.top_tracks
              .filter((t) => t.name.toLowerCase().includes(q))
              .slice(0, 5)
              .map((t) => ({
                type: "track" as const,
                key: t.key,
                name: t.name,
                subtitle: t.artist,
                plays: t.plays,
                hours: t.hours,
                image_url: null,
              }))
          : [];
      const albums =
        q && (wantAll || entityType === "album")
          ? MOCK_OVERVIEW_STATIC.top_albums
              .filter((al) => al.name.toLowerCase().includes(q))
              .slice(0, 5)
              .map((al) => ({
                type: "album" as const,
                key: al.key,
                name: al.name,
                subtitle: al.artist,
                plays: al.plays,
                hours: al.hours,
                image_url: null,
              }))
          : [];
      const genres =
        q && (wantAll || entityType === "genre")
          ? MOCK_TAXONOMY.broad_genres
              .filter((g) => g.toLowerCase().includes(q))
              .slice(0, 5)
              .map((g) => ({
                type: "genre" as const,
                key: g,
                name: g,
                subtitle: "Broad Genre",
                plays: 120,
                hours: 8.5,
                image_url: null,
              }))
          : [];
      await fulfillJson(route, { query: q, artists, tracks, albums, genres });
      return;
    }

    if (pathname === "/api/analytics/habits") {
      await fulfillJson(route, MOCK_HABITS_STATIC);
      return;
    }

    if (pathname === "/api/analytics/entity") {
      const entityType = (url.searchParams.get("entity_type") || "artist") as "artist" | "track" | "album" | "genre";
      const key = url.searchParams.get("key") || "aurora drift";
      await fulfillJson(route, makeEntityDetail(entityType, key));
      return;
    }

    if (pathname === "/api/analytics/entity/timeline-slice") {
      const entityType = (url.searchParams.get("entity_type") || "artist") as "artist" | "track" | "album" | "genre";
      const key = url.searchParams.get("key") || "aurora drift";
      const sliceStart = url.searchParams.get("slice_start") || "2024-10-01";
      const sliceEnd = url.searchParams.get("slice_end") || "2024-10-31";
      await fulfillJson(route, makeEntityTimelineSlice(entityType, key, sliceStart, sliceEnd));
      return;
    }

    if (pathname === "/api/entity/info") {
      const entityType = (url.searchParams.get("entity_type") || "artist") as "artist" | "track" | "album" | "genre";
      const key = url.searchParams.get("key") || "aurora drift";
      const title = url.searchParams.get("title") || "Aurora Drift";
      await fulfillJson(route, makeEntityExternalInfo(entityType, key, title));
      return;
    }

    if (pathname === "/api/graph/preview") {
      const entityType = (url.searchParams.get("entity_type") || "artist") as "artist" | "track" | "genre";
      const key = url.searchParams.get("key") || "aurora drift";
      const title = url.searchParams.get("title") || "Aurora Drift";
      await fulfillJson(route, makeGraphAudioPreview(entityType, key, title));
      return;
    }

    if (pathname === "/api/spotify/live/overview") {
      const timeRange = (url.searchParams.get("time_range") || "long_term") as
        | "short_term"
        | "medium_term"
        | "long_term";
      const label =
        timeRange === "short_term"
          ? "Last 4 Weeks"
          : timeRange === "medium_term"
          ? "Last 6 Months"
          : "Last 12 Months";
      await fulfillJson(route, {
        ...MOCK_LIVE_OVERVIEW,
        time_range: timeRange,
        time_range_label: label,
      });
      return;
    }

    if (pathname === "/api/spotify/live/genres") {
      await fulfillJson(route, MOCK_GENRE_TIMELINE_LIVE);
      return;
    }

    if (pathname === "/api/spotify/live/graph") {
      await fulfillJson(route, MOCK_GRAPH_LIVE);
      return;
    }

    if (pathname === "/api/spotify/live/habits") {
      await fulfillJson(route, MOCK_HABITS_LIVE);
      return;
    }

    // Fail loudly if an unmocked API route is hit during deterministic tests
    await fulfillJson(route, { detail: `Unmocked API endpoint: ${method} ${pathname}` }, 404);
  });
}
