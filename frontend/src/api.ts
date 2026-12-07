import { DEMO_MODE_ENABLED, getDemoTransport } from "./demoAdapter";
import type {
  AuthStatusResponse,
  CacheStatus,
  Dataset,
  EnrichmentStatus,
  EntityDetail,
  EntityExternalInfo,
  EntitySearchApiResponse,
  EntityTimelineSlice,
  GenreTimelineResponse,
  GlobalFilters,
  GraphAudioPreview,
  GraphEdgeMode,
  GraphIntentMode,
  GraphResponse,
  HabitsResponse,
  HomeRecentResponse,
  ListeningSourceMode,
  OverviewData,
  PublicSettings,
  RankingsResponse,
  RecommendationItem,
  RecommendationsResponse,
  SpotifyAuthStartResponse,
  SpotifyConnectionStatus,
  SpotifyLiveGenreTimelineResponse,
  SpotifyLiveGraphResponse,
  SpotifyLiveHabitsResponse,
  SpotifyLiveOverview,
  SpotifyTimeRange,
  TaxonomyResponse,
  TimeMachineEntity,
  TimeMachineGranularity,
  TimeMachineMetric,
  TimeMachineResponse,
} from "./types";

const MAX_CLIENT_CACHE_ENTRIES = 100;
const MAX_TTL_CACHE_ENTRIES = 40;
export const LISTENING_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

const clientCache = new Map<string, unknown>();
const inFlightRequests = new Map<string, Promise<unknown>>();
const ttlCache = new Map<string, { data: unknown; fetchedAt: number }>();
const ttlInFlight = new Map<string, Promise<unknown>>();
const versionListeners = new Set<(nextVersion: number) => void>();
let currentDataVersion = 1;

export function getClientDataVersion(): number {
  return currentDataVersion;
}

export function subscribeDataVersionChange(listener: (nextVersion: number) => void): () => void {
  versionListeners.add(listener);
  return () => {
    versionListeners.delete(listener);
  };
}

export function invalidateListeningCache(urlPrefix?: string): void {
  if (!urlPrefix) {
    ttlCache.clear();
    ttlInFlight.clear();
    return;
  }
  for (const key of Array.from(ttlCache.keys())) {
    if (key.includes(urlPrefix)) {
      ttlCache.delete(key);
    }
  }
  for (const key of Array.from(ttlInFlight.keys())) {
    if (key.includes(urlPrefix)) {
      ttlInFlight.delete(key);
    }
  }
}

export function syncClientDataVersion(nextVersion?: number | null): boolean {
  if (typeof nextVersion !== "number" || !Number.isFinite(nextVersion)) {
    return false;
  }
  if (nextVersion !== currentDataVersion) {
    currentDataVersion = nextVersion;
    clientCache.clear();
    inFlightRequests.clear();
    ttlCache.clear();
    ttlInFlight.clear();
    for (const listener of versionListeners) {
      listener(nextVersion);
    }
    return true;
  }
  return false;
}

export function clearClientAnalyticsCache(): void {
  clientCache.clear();
  inFlightRequests.clear();
  ttlCache.clear();
  ttlInFlight.clear();
}

function lruGet<T>(key: string): T | undefined {
  if (!clientCache.has(key)) return undefined;
  const val = clientCache.get(key) as T;
  // Touch entry to maintain LRU recency order
  clientCache.delete(key);
  clientCache.set(key, val);
  return val;
}

function lruSet(key: string, value: unknown): void {
  if (clientCache.has(key)) {
    clientCache.delete(key);
  }
  clientCache.set(key, value);
  while (clientCache.size > MAX_CLIENT_CACHE_ENTRIES) {
    const oldestKey = clientCache.keys().next().value;
    if (oldestKey !== undefined) {
      clientCache.delete(oldestKey);
    } else {
      break;
    }
  }
}

function buildQuery(filters: GlobalFilters, extra: Record<string, string | number | boolean | undefined> = {}): string {
  const params = new URLSearchParams();
  params.set("dataset_id", String(filters.datasetId));
  if (filters.startDate) params.set("start_date", filters.startDate);
  if (filters.endDate) params.set("end_date", filters.endDate);
  params.set("min_seconds", String(filters.minSeconds));
  params.set("include_skipped", String(filters.includeSkipped));
  params.set("shuffle_mode", filters.shuffleMode);
  params.set("media_types", [...filters.mediaTypes].sort().join(",") || "music");
  if (filters.broadGenre) params.set("broad_genre", filters.broadGenre);

  for (const [k, v] of Object.entries(extra)) {
    if (v !== undefined && v !== "") {
      params.set(k, String(v));
    }
  }
  return params.toString();
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const err = await res.json();
      detail = err.detail || detail;
    } catch {
      // ignore
    }
    throw new Error(detail);
  }
  return res.json();
}

async function cachedFetchJson<T>(url: string, bypassCache = false): Promise<T> {
  const cacheKey = `${currentDataVersion}::${url}`;

  if (!bypassCache) {
    const cached = lruGet<T>(cacheKey);
    if (cached !== undefined) {
      return cached;
    }
    const existing = inFlightRequests.get(cacheKey);
    if (existing) {
      return existing as Promise<T>;
    }
  }

  const fetchUrl = bypassCache ? `${url}${url.includes("?") ? "&" : "?"}refresh=true` : url;
  const reqPromise = (async () => {
    const res = await fetch(fetchUrl);
    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const err = await res.json();
        detail = err.detail || detail;
      } catch {
        // ignore
      }
      throw new Error(detail);
    }
    const headerVerRaw = res.headers.get("X-Data-Version");
    const headerVer = headerVerRaw ? Number(headerVerRaw) : NaN;
    const data = (await res.json()) as T;

    if (Number.isFinite(headerVer) && headerVer !== currentDataVersion) {
      syncClientDataVersion(headerVer);
    }
    const finalKey = `${currentDataVersion}::${url}`;
    lruSet(finalKey, data);
    return data;
  })();

  if (!bypassCache) {
    inFlightRequests.set(cacheKey, reqPromise);
  }
  try {
    return await reqPromise;
  } finally {
    inFlightRequests.delete(cacheKey);
  }
}

function ttlSet(key: string, data: unknown, fetchedAt: number): void {
  if (ttlCache.has(key)) {
    ttlCache.delete(key);
  }
  ttlCache.set(key, { data, fetchedAt });
  while (ttlCache.size > MAX_TTL_CACHE_ENTRIES) {
    const oldestKey = ttlCache.keys().next().value;
    if (oldestKey !== undefined) {
      ttlCache.delete(oldestKey);
    } else {
      break;
    }
  }
}

async function ttlFetchJson<T>(url: string, ttlMs: number, bypassCache = false): Promise<T> {
  const cacheKey = `${currentDataVersion}::${url}`;
  const now = Date.now();

  if (!bypassCache) {
    const entry = ttlCache.get(cacheKey);
    if (entry && now - entry.fetchedAt < ttlMs) {
      // Touch for LRU order
      ttlCache.delete(cacheKey);
      ttlCache.set(cacheKey, entry);
      return entry.data as T;
    }
    const existing = ttlInFlight.get(cacheKey);
    if (existing) {
      return existing as Promise<T>;
    }
  }

  const fetchUrl = bypassCache ? `${url}${url.includes("?") ? "&" : "?"}refresh=true` : url;
  const reqPromise = (async () => {
    const res = await fetch(fetchUrl);
    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const err = await res.json();
        detail = err.detail || detail;
      } catch {
        // ignore
      }
      throw new Error(detail);
    }
    const headerVerRaw = res.headers.get("X-Data-Version");
    const headerVer = headerVerRaw ? Number(headerVerRaw) : NaN;
    const data = (await res.json()) as T;

    if (Number.isFinite(headerVer) && headerVer !== currentDataVersion) {
      syncClientDataVersion(headerVer);
    }

    // Preserve true server freshness timestamp when served from backend cache
    const completedAt = Date.now();
    let storedAt = completedAt;
    const maybeCached = data as { from_cache?: boolean; fetched_at?: string };
    if (maybeCached?.from_cache && maybeCached.fetched_at) {
      const parsed = Date.parse(maybeCached.fetched_at);
      if (Number.isFinite(parsed) && parsed <= completedAt && completedAt - parsed < ttlMs - 1000) {
        storedAt = parsed;
      }
    }

    const finalKey = `${currentDataVersion}::${url}`;
    ttlSet(finalKey, data, storedAt);
    return data;
  })();

  if (!bypassCache) {
    ttlInFlight.set(cacheKey, reqPromise);
  }
  try {
    return await reqPromise;
  } finally {
    ttlInFlight.delete(cacheKey);
  }
}

const liveApi = {
  getAuthStatus: async (): Promise<AuthStatusResponse> => {
    try {
      const res = await fetch("/api/auth/status");
      if (res.status === 404) {
        return { hosted_mode: false, authenticated: true, user: null };
      }
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      return (await res.json()) as AuthStatusResponse;
    } catch {
      return { hosted_mode: false, authenticated: true, user: null };
    }
  },

  loginHosted: (username: string, password: string) =>
    fetchJson<AuthStatusResponse>("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    }),

  logoutHosted: async () => {
    const res = await fetchJson<{ ok: boolean }>("/api/auth/logout", {
      method: "POST",
    });
    clearClientAnalyticsCache();
    return res;
  },

  getDatasets: async () => {
    const res = await fetchJson<{ datasets: Dataset[]; data_version?: number }>("/api/datasets");
    syncClientDataVersion(res.data_version);
    return res;
  },

  uploadDataset: async (name: string, files: File[]): Promise<{ dataset: Dataset; data_version?: number }> => {
    const fd = new FormData();
    fd.append("name", name);
    for (const file of files) {
      fd.append("files", file);
    }
    const res = await fetchJson<{ dataset: Dataset; data_version?: number }>("/api/datasets/upload", {
      method: "POST",
      body: fd,
    });
    if (!syncClientDataVersion(res.data_version)) {
      clearClientAnalyticsCache();
    }
    return res;
  },

  deleteDataset: async (id: number) => {
    const res = await fetchJson<{ deleted: number; data_version?: number }>(`/api/datasets/${id}`, {
      method: "DELETE",
    });
    if (!syncClientDataVersion(res.data_version)) {
      clearClientAnalyticsCache();
    }
    return res;
  },

  getCacheStatus: () => fetchJson<CacheStatus>("/api/cache/status"),

  refreshCache: async () => {
    const res = await fetchJson<CacheStatus>("/api/cache/refresh", { method: "POST" });
    if (!syncClientDataVersion(res.data_version)) {
      clearClientAnalyticsCache();
    }
    return res;
  },

  getOverview: (filters: GlobalFilters, bypassCache = false) =>
    cachedFetchJson<OverviewData>(`/api/analytics/overview?${buildQuery(filters)}`, bypassCache),

  getRankings: (
    filters: GlobalFilters,
    opts: { entity: "tracks" | "artists" | "albums"; metric: string; spanPenalty: number; minPlays: number; limit?: number },
    bypassCache = false
  ) =>
    cachedFetchJson<RankingsResponse>(
      `/api/analytics/rankings?${buildQuery(filters, {
        entity: opts.entity,
        metric: opts.metric,
        span_penalty: opts.spanPenalty,
        min_plays: opts.minPlays,
        limit: opts.limit ?? 40,
      })}`,
      bypassCache
    ),

  getGenreTimeline: (
    filters: GlobalFilters,
    opts: {
      granularity: "month" | "quarter" | "year";
      level: "broad" | "subgenre";
      parentGenre?: string;
      topN: number;
      valueMode: "hours" | "plays" | "share";
      includeUnclassified: boolean;
    },
    bypassCache = false
  ) =>
    cachedFetchJson<GenreTimelineResponse>(
      `/api/analytics/genre-timeline?${buildQuery(filters, {
        granularity: opts.granularity,
        level: opts.level,
        parent_genre: opts.parentGenre,
        top_n: opts.topN,
        value_mode: opts.valueMode,
        include_unclassified: opts.includeUnclassified,
      })}`,
      bypassCache
    ),

  getHabits: (filters: GlobalFilters, bypassCache = false) =>
    cachedFetchJson<HabitsResponse>(`/api/analytics/habits?${buildQuery(filters)}`, bypassCache),

  getTimeMachine: (
    datasetId: number,
    opts: {
      entity: TimeMachineEntity;
      granularity: TimeMachineGranularity;
      metric: TimeMachineMetric;
    },
    bypassCache = false
  ) => {
    const params = new URLSearchParams();
    params.set("dataset_id", String(datasetId));
    params.set("entity", opts.entity);
    params.set("granularity", opts.granularity);
    params.set("metric", opts.metric);
    return cachedFetchJson<TimeMachineResponse>(
      `/api/analytics/time-machine?${params.toString()}`,
      bypassCache
    );
  },

  getGraph: (
    filters: GlobalFilters,
    opts: {
      nodeType: "artist" | "track" | "genre";
      edgeMode: GraphEdgeMode;
      intentMode?: GraphIntentMode;
      topN: number;
      minPlays: number;
      minEdgeWeight: number;
      sessionGapMinutes: number;
      maxEdgesPerNode?: number;
      overrideStartDate?: string;
      overrideEndDate?: string;
    },
    bypassCache = false
  ) => {
    const f2: GlobalFilters = {
      ...filters,
      startDate: opts.overrideStartDate ?? filters.startDate,
      endDate: opts.overrideEndDate ?? filters.endDate,
    };
    return cachedFetchJson<GraphResponse>(
      `/api/analytics/graph?${buildQuery(f2, {
        node_type: opts.nodeType,
        edge_mode: opts.edgeMode,
        intent_mode: opts.intentMode ?? "deliberate",
        top_n: opts.topN,
        min_plays: opts.minPlays,
        min_edge_weight: opts.minEdgeWeight,
        session_gap_minutes: opts.sessionGapMinutes,
        max_edges_per_node: opts.maxEdgesPerNode ?? 6,
      })}`,
      bypassCache
    );
  },

  searchEntities: (
    datasetId: number,
    query: string,
    opts?: {
      entityType?: "all" | "artist" | "track" | "album" | "genre";
      limit?: number;
      signal?: AbortSignal;
    }
  ): Promise<EntitySearchApiResponse> => {
    const params = new URLSearchParams();
    params.set("dataset_id", String(datasetId));
    params.set("q", query);
    params.set("entity_type", opts?.entityType ?? "all");
    params.set("limit", String(opts?.limit ?? 6));
    return fetchJson<EntitySearchApiResponse>(`/api/analytics/search?${params.toString()}`, {
      signal: opts?.signal,
    });
  },

  getEntityDetail: (
    filters: GlobalFilters,
    entityType: "artist" | "track" | "album" | "genre",
    key: string,
    bypassCache = false
  ) =>
    cachedFetchJson<EntityDetail>(
      `/api/analytics/entity?${buildQuery(filters, { entity_type: entityType, key })}`,
      bypassCache
    ),

  getEntityTimelineSlice: (
    filters: GlobalFilters,
    opts: {
      entityType: "artist" | "track" | "album" | "genre";
      key: string;
      sliceStart: string;
      sliceEnd: string;
      includeTimeline?: boolean;
    },
    bypassCache = false
  ) =>
    cachedFetchJson<EntityTimelineSlice>(
      `/api/analytics/entity/timeline-slice?${buildQuery(filters, {
        entity_type: opts.entityType,
        key: opts.key,
        slice_start: opts.sliceStart,
        slice_end: opts.sliceEnd,
        include_timeline: opts.includeTimeline ?? true,
      })}`,
      bypassCache
    ),

  getEntityExternalInfo: (opts: {
    entityType: "artist" | "track" | "album" | "genre";
    key: string;
    title: string;
    subtitle?: string;
    refresh?: boolean;
  }) => {
    const params = new URLSearchParams();
    params.set("entity_type", opts.entityType);
    params.set("key", opts.key);
    params.set("title", opts.title);
    if (opts.subtitle) params.set("subtitle", opts.subtitle);
    return cachedFetchJson<EntityExternalInfo>(
      `/api/entity/info?${params.toString()}`,
      Boolean(opts.refresh)
    );
  },

  getGraphAudioPreview: (opts: {
    entityType: "artist" | "track" | "genre";
    key: string;
    title: string;
    subtitle?: string;
    datasetId?: number;
    refresh?: boolean;
  }) => {
    const params = new URLSearchParams();
    params.set("entity_type", opts.entityType);
    params.set("key", opts.key);
    params.set("title", opts.title);
    if (opts.subtitle) params.set("subtitle", opts.subtitle);
    if (opts.datasetId !== undefined) params.set("dataset_id", String(opts.datasetId));
    if (opts.refresh) params.set("refresh", "true");
    return fetchJson<GraphAudioPreview>(`/api/graph/preview?${params.toString()}`);
  },

  getSettings: () => fetchJson<{ settings: PublicSettings }>("/api/settings"),

  saveSettings: (body: {
    spotify_client_id?: string;
    spotify_client_secret?: string;
    lastfm_api_key?: string;
  }) =>
    fetchJson<{ settings: PublicSettings }>("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),

  getEnrichmentStatus: async () => {
    const res = await fetchJson<EnrichmentStatus>("/api/enrichment/status");
    syncClientDataVersion(res.data_version);
    return res;
  },

  startEnrichment: (body: {
    dataset_id: number | null;
    providers: string[];
    max_artists: number;
    max_tracks: number;
    retry_untagged?: boolean;
  }) =>
    fetchJson<EnrichmentStatus>("/api/enrichment/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),

  stopEnrichment: () => fetchJson<EnrichmentStatus>("/api/enrichment/stop", { method: "POST" }),

  getTaxonomy: (datasetId?: number) =>
    fetchJson<TaxonomyResponse>(datasetId ? `/api/genres/taxonomy?dataset_id=${datasetId}` : "/api/genres/taxonomy"),

  saveTaxonomy: async (overrides: TaxonomyResponse["overrides"]) => {
    const res = await fetchJson<{
      overrides: TaxonomyResponse["overrides"];
      broad_genres: string[];
      data_version?: number;
    }>("/api/genres/taxonomy", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(overrides),
    });
    if (!syncClientDataVersion(res.data_version)) {
      clearClientAnalyticsCache();
    }
    return res;
  },

  getSpotifyStatus: (verify = false) =>
    fetchJson<SpotifyConnectionStatus>(`/api/spotify/status?verify=${verify ? "true" : "false"}`),

  startSpotifyAuth: (frontendOrigin: string) =>
    fetchJson<SpotifyAuthStartResponse>("/api/spotify/auth/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ frontend_origin: frontendOrigin }),
    }),

  refreshSpotifyAuth: async () => {
    const res = await fetchJson<SpotifyConnectionStatus>("/api/spotify/auth/refresh", {
      method: "POST",
    });
    invalidateListeningCache();
    return res;
  },

  disconnectSpotify: async () => {
    const res = await fetchJson<SpotifyConnectionStatus>("/api/spotify/disconnect", {
      method: "POST",
    });
    invalidateListeningCache();
    return res;
  },

  getSpotifyLiveOverview: (
    timeRange: SpotifyTimeRange,
    datasetId?: number,
    refresh = false
  ) => {
    const params = new URLSearchParams();
    params.set("time_range", timeRange);
    if (datasetId !== undefined) params.set("dataset_id", String(datasetId));
    if (refresh) params.set("refresh", "true");
    return fetchJson<SpotifyLiveOverview>(`/api/spotify/live/overview?${params.toString()}`);
  },

  getSpotifyLiveGenres: (opts: {
    level: "broad" | "subgenre";
    parentGenre?: string;
    topN: number;
    valueMode: "share" | "score";
    includeUnclassified: boolean;
    refresh?: boolean;
  }) => {
    const params = new URLSearchParams();
    params.set("level", opts.level);
    if (opts.parentGenre) params.set("parent_genre", opts.parentGenre);
    params.set("top_n", String(opts.topN));
    params.set("value_mode", opts.valueMode);
    params.set("include_unclassified", String(opts.includeUnclassified));
    if (opts.refresh) params.set("refresh", "true");
    return fetchJson<SpotifyLiveGenreTimelineResponse>(`/api/spotify/live/genres?${params.toString()}`);
  },

  getSpotifyLiveGraph: (opts: {
    nodeType: "artist" | "track" | "genre";
    edgeMode: "session" | "era" | "genre";
    topN: number;
    minEdgeWeight: number;
    sessionGapMinutes: number;
    maxEdgesPerNode?: number;
    refresh?: boolean;
  }) => {
    const params = new URLSearchParams();
    params.set("node_type", opts.nodeType);
    params.set("edge_mode", opts.edgeMode);
    params.set("top_n", String(opts.topN));
    params.set("min_edge_weight", String(opts.minEdgeWeight));
    params.set("session_gap_minutes", String(opts.sessionGapMinutes));
    params.set("max_edges_per_node", String(opts.maxEdgesPerNode ?? 6));
    if (opts.refresh) params.set("refresh", "true");
    return fetchJson<SpotifyLiveGraphResponse>(`/api/spotify/live/graph?${params.toString()}`);
  },

  getSpotifyLiveHabits: (datasetId?: number, refresh = false) => {
    const params = new URLSearchParams();
    if (datasetId !== undefined) params.set("dataset_id", String(datasetId));
    if (refresh) params.set("refresh", "true");
    return fetchJson<SpotifyLiveHabitsResponse>(`/api/spotify/live/habits?${params.toString()}`);
  },

  getHomeRecent: (opts: {
    datasetId?: number;
    source?: ListeningSourceMode;
    refresh?: boolean;
  }) => {
    const params = new URLSearchParams();
    if (opts.datasetId !== undefined) params.set("dataset_id", String(opts.datasetId));
    if (opts.source) params.set("source", opts.source);
    const qs = params.toString();
    const baseUrl = qs ? `/api/listening/home?${qs}` : "/api/listening/home";
    return ttlFetchJson<HomeRecentResponse>(baseUrl, LISTENING_CACHE_TTL_MS, Boolean(opts.refresh));
  },

  getRecommendations: (opts: {
    datasetId?: number;
    source?: ListeningSourceMode;
    allowKnownDeepCuts?: boolean;
    wildcardGenre?: string;
    throwbackGenre?: string;
    seedOffset?: number;
    refresh?: boolean;
  }) => {
    const params = new URLSearchParams();
    if (opts.datasetId !== undefined) params.set("dataset_id", String(opts.datasetId));
    if (opts.source) params.set("source", opts.source);
    if (opts.allowKnownDeepCuts) params.set("allow_known_deep_cuts", "true");
    if (opts.wildcardGenre) params.set("wildcard_genre", opts.wildcardGenre);
    if (opts.throwbackGenre) params.set("throwback_genre", opts.throwbackGenre);
    if (opts.seedOffset !== undefined) params.set("seed_offset", String(opts.seedOffset));
    const qs = params.toString();
    const baseUrl = qs ? `/api/recommendations?${qs}` : "/api/recommendations";
    return ttlFetchJson<RecommendationsResponse>(baseUrl, LISTENING_CACHE_TTL_MS, Boolean(opts.refresh));
  },

  getSavedRecommendations: () =>
    fetchJson<{ items: RecommendationItem[] }>("/api/recommendations/saved"),

  saveRecommendationFeedback: (
    item: RecommendationItem,
    action: "saved" | "dismissed"
  ) =>
    fetchJson<{ item_key: string; action: string; created_at: string }>(
      "/api/recommendations/feedback",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          item_key: item.item_key,
          entity_type: item.entity_type,
          action,
          title: item.title,
          subtitle: item.subtitle,
          album_name: item.album_name,
          image_url: item.image_url,
          preview_url: item.preview_url,
          spotify_url: item.spotify_url,
          genre: item.genre,
          reason: item.reason,
          shelf: item.shelf,
          novelty: item.novelty,
        }),
      }
    ),

  deleteRecommendationFeedback: (itemKey: string) =>
    fetchJson<{ item_key: string; deleted: boolean }>(
      `/api/recommendations/feedback/${encodeURIComponent(itemKey)}`,
      { method: "DELETE" }
    ),

  clearDismissedRecommendations: () =>
    fetchJson<{ cleared: number }>("/api/recommendations/dismissed", {
      method: "DELETE",
    }),
};

type ApiClient = typeof liveApi;

export const isDemoMode = DEMO_MODE_ENABLED;

export const api: ApiClient = DEMO_MODE_ENABLED
  ? (new Proxy(liveApi, {
      get(_target, prop: string) {
        return async (...args: unknown[]) => {
          const demo = await getDemoTransport();
          const fn = (demo as Record<string, (...a: unknown[]) => unknown>)[prop];
          if (typeof fn !== "function") {
            throw new Error(`Demo Mode does not implement api.${prop}`);
          }
          return fn(...args);
        };
      },
    }) as ApiClient)
  : liveApi;
