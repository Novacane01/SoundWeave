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
  SearchEntityResult,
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
} from "./types.ts";

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface DemoSnapshot {
  version: number;
  generated_at: string;
  dataset: Dataset;
  taxonomy: TaxonomyResponse;
  enrichment: EnrichmentStatus;
  spotify_status: SpotifyConnectionStatus;
  overview: OverviewData;
  overview_12m: OverviewData;
  rankings: Record<string, RankingsResponse>;
  genre_timelines: Record<string, GenreTimelineResponse>;
  time_machine: Record<string, TimeMachineResponse>;
  graphs: Record<string, GraphResponse>;
  habits: HabitsResponse;
  home: {
    export: HomeRecentResponse;
    live: HomeRecentResponse;
  };
  recommendations: {
    export: RecommendationsResponse;
    live: RecommendationsResponse;
  };
  spotify_live: {
    overview: Record<SpotifyTimeRange, SpotifyLiveOverview>;
    genres: SpotifyLiveGenreTimelineResponse;
    graph: SpotifyLiveGraphResponse;
    habits: SpotifyLiveHabitsResponse;
  };
  entities: Record<string, EntityDetail>;
  search_index: SearchEntityResult[];
}

interface StoredFeedbackState {
  saved: Record<string, RecommendationItem>;
  dismissed: string[];
}

const FEEDBACK_STORAGE_KEY = "soundweave_demo_feedback_v1";
const READ_ONLY_MSG =
  "Demo Mode is read-only. Clone or Docker-run SoundWeave locally to load your own Spotify history.";

export const DEMO_MODE_ENABLED: boolean = Boolean(
  (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_DEMO_MODE ===
    "true"
);

function readFeedback(storage: StorageLike | null): StoredFeedbackState {
  if (!storage) return { saved: {}, dismissed: [] };
  try {
    const raw = storage.getItem(FEEDBACK_STORAGE_KEY);
    if (!raw) return { saved: {}, dismissed: [] };
    const parsed = JSON.parse(raw) as Partial<StoredFeedbackState>;
    return {
      saved: parsed.saved && typeof parsed.saved === "object" ? parsed.saved : {},
      dismissed: Array.isArray(parsed.dismissed) ? parsed.dismissed : [],
    };
  } catch {
    return { saved: {}, dismissed: [] };
  }
}

function writeFeedback(storage: StorageLike | null, state: StoredFeedbackState): void {
  if (!storage) return;
  try {
    storage.setItem(FEEDBACK_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage quota errors
  }
}

function fallbackEntityDetail(
  snapshot: DemoSnapshot,
  entityType: "artist" | "track" | "album" | "genre",
  key: string
): EntityDetail {
  const match = snapshot.search_index.find(
    (item) => item.type === entityType && item.key.toLowerCase() === key.toLowerCase()
  );
  return {
    entity_type: entityType,
    key,
    title: match?.name || key,
    subtitle: match?.subtitle || entityType,
    image_url: match?.image_url ?? null,
    release_year: null,
    popularity: 65,
    primary_genre: entityType === "genre" ? key : match?.subtitle || "Indie & Alternative",
    broad_genres: [entityType === "genre" ? key : match?.subtitle || "Indie & Alternative"],
    raw_genres: [],
    plays: match?.plays ?? 0,
    hours: match?.hours ?? 0,
    first_played: snapshot.dataset.min_ts,
    last_played: snapshot.dataset.max_ts,
    peak_month: null,
    peak_label: null,
    peak_month_plays: 0,
    skip_rate: 0.1,
    shuffle_rate: 0.25,
    timeline_granularity: "month",
    timeline: [],
    children_type: entityType === "genre" ? "artist" : "track",
    top_children: [],
    neighbors: [],
  };
}

export function createDemoTransport(
  snapshot: DemoSnapshot,
  storage: StorageLike | null = typeof window !== "undefined" ? window.localStorage : null
) {
  const rejectReadOnly = async (): Promise<never> => {
    throw new Error(READ_ONLY_MSG);
  };

  return {
    getAuthStatus: async (): Promise<AuthStatusResponse> => ({
      hosted_mode: false,
      authenticated: true,
      user: null,
    }),

    loginHosted: rejectReadOnly,

    logoutHosted: async () => ({ ok: true }),

    getDatasets: async () => ({
      datasets: [snapshot.dataset],
      data_version: 1,
    }),

    uploadDataset: async (_name: string, _files: File[]): Promise<{ dataset: Dataset; data_version?: number }> =>
      rejectReadOnly(),

    deleteDataset: async (_id: number): Promise<{ deleted: number; data_version?: number }> =>
      rejectReadOnly(),

    getCacheStatus: async (): Promise<CacheStatus> => ({
      data_version: 1,
      memory_entries: 1,
      disk_entries: 0,
      disk_bytes: 0,
    }),

    refreshCache: async (): Promise<CacheStatus> => ({
      data_version: 1,
      memory_entries: 1,
      disk_entries: 0,
      disk_bytes: 0,
    }),

    getOverview: async (filters: GlobalFilters): Promise<OverviewData> => {
      if (filters.startDate && filters.startDate >= "2025-07-01" && snapshot.overview_12m) {
        return snapshot.overview_12m;
      }
      return snapshot.overview;
    },

    getRankings: async (
      _filters: GlobalFilters,
      opts: {
        entity: "tracks" | "artists" | "albums";
        metric: string;
        spanPenalty: number;
        minPlays: number;
        limit?: number;
      }
    ): Promise<RankingsResponse> => {
      const exact = snapshot.rankings[`${opts.entity}:${opts.metric}`];
      if (exact) return exact;
      const byEntity = snapshot.rankings[`${opts.entity}:plays`] || snapshot.rankings[`${opts.entity}:hours`];
      if (byEntity) return byEntity;
      return Object.values(snapshot.rankings)[0];
    },

    getGenreTimeline: async (
      _filters: GlobalFilters,
      opts: {
        granularity: "month" | "quarter" | "year";
        level: "broad" | "subgenre";
        parentGenre?: string;
        topN: number;
        valueMode: "hours" | "plays" | "share";
        includeUnclassified: boolean;
      }
    ): Promise<GenreTimelineResponse> => {
      const base =
        snapshot.genre_timelines[`${opts.granularity}:${opts.level}:${opts.valueMode}`] ||
        snapshot.genre_timelines[`${opts.granularity}:broad:${opts.valueMode}`] ||
        snapshot.genre_timelines["quarter:broad:hours"] ||
        Object.values(snapshot.genre_timelines)[0];

      if (opts.level === "subgenre" && opts.parentGenre && base) {
        const parent = opts.parentGenre;
        const allowedTags = new Set<string>();
        for (const [tag, broad] of Object.entries(snapshot.taxonomy?.overrides?.tag_to_broad || {})) {
          if (broad === parent) allowedTags.add(tag.toLowerCase());
        }
        // Build tag -> primary broad genre association from snapshot taxonomy artists
        const tagCounts = new Map<string, Map<string, number>>();
        for (const a of snapshot.taxonomy?.artists || []) {
          const primary = a.primary_broad_genre;
          if (!primary) continue;
          for (const raw of a.raw_genres || []) {
            const key = raw.toLowerCase();
            const counts = tagCounts.get(key) || new Map<string, number>();
            counts.set(primary, (counts.get(primary) || 0) + Math.max(1, a.plays || 1));
            tagCounts.set(key, counts);
          }
        }
        for (const [tagKey, counts] of tagCounts.entries()) {
          let bestBroad = "";
          let bestWeight = -1;
          for (const [bg, w] of counts.entries()) {
            if (w > bestWeight) {
              bestWeight = w;
              bestBroad = bg;
            }
          }
          if (bestBroad === parent) allowedTags.add(tagKey);
        }

        const matchingSeries = base.series.filter(
          (s) => s !== "Other" && s !== "Unclassified" && allowedTags.has(s.toLowerCase())
        );
        const matchingSet = new Set(matchingSeries);
        const filteredSummaryRaw = base.summary.filter((item) => matchingSet.has(item.genre));
        const sumTotal = filteredSummaryRaw.reduce((acc, item) => acc + (Number(item.value) || 0), 0);
        const filteredSummary = filteredSummaryRaw.map((item) => ({
          ...item,
          share: sumTotal > 0 ? Math.round((item.value / sumTotal) * 10000) / 100 : 0,
        }));

        const filteredTimeline = base.timeline.map((row) => {
          const next: { period: string; [key: string]: string | number } = { period: String(row.period) };
          let rowSum = 0;
          for (const g of matchingSeries) {
            rowSum += Number(row[g] || 0);
          }
          for (const g of matchingSeries) {
            const rawVal = Number(row[g] || 0);
            next[g] =
              opts.valueMode === "share"
                ? rowSum > 0
                  ? Math.round((rawVal / rowSum) * 10000) / 100
                  : 0
                : Math.round(rawVal * 100) / 100;
          }
          next._total = Math.round(rowSum * 100) / 100;
          return next;
        });

        return {
          ...base,
          parent_genre: parent,
          series: matchingSeries,
          summary: filteredSummary,
          timeline: filteredTimeline,
        };
      }

      return base;
    },

    getHabits: async (_filters: GlobalFilters): Promise<HabitsResponse> => snapshot.habits,

    getTimeMachine: async (
      _datasetId: number,
      opts: {
        entity: TimeMachineEntity;
        granularity: TimeMachineGranularity;
        metric: TimeMachineMetric;
      }
    ): Promise<TimeMachineResponse> => {
      return (
        snapshot.time_machine[`${opts.entity}:${opts.granularity}:${opts.metric}`] ||
        snapshot.time_machine[`${opts.entity}:${opts.granularity}:hours`] ||
        snapshot.time_machine[`track:${opts.granularity}:hours`] ||
        Object.values(snapshot.time_machine)[0]
      );
    },

    getGraph: async (
      _filters: GlobalFilters,
      opts: {
        nodeType: "artist" | "track" | "genre";
        edgeMode: GraphEdgeMode;
        intentMode?: GraphIntentMode;
      }
    ): Promise<GraphResponse> => {
      const normEdge = opts.edgeMode === "session" ? "transition" : opts.edgeMode;
      return (
        snapshot.graphs[`${opts.nodeType}:${normEdge}:deliberate`] ||
        snapshot.graphs[`${opts.nodeType}:era:deliberate`] ||
        snapshot.graphs["artist:genre:deliberate"] ||
        Object.values(snapshot.graphs)[0]
      );
    },

    searchEntities: async (
      _datasetId: number,
      query: string,
      opts?: {
        entityType?: "all" | "artist" | "track" | "album" | "genre";
        limit?: number;
      }
    ): Promise<EntitySearchApiResponse> => {
      const q = (query || "").trim().toLowerCase();
      const limit = opts?.limit ?? 6;
      const wanted = opts?.entityType ?? "all";

      const rankMatch = (items: SearchEntityResult[]) => {
        const matched = q
          ? items.filter(
              (it) =>
                it.name.toLowerCase().includes(q) || it.subtitle.toLowerCase().includes(q)
            )
          : items;
        return matched
          .sort((a, b) => {
            const aPref = q && a.name.toLowerCase().startsWith(q) ? 1 : 0;
            const bPref = q && b.name.toLowerCase().startsWith(q) ? 1 : 0;
            if (aPref !== bPref) return bPref - aPref;
            return b.plays - a.plays;
          })
          .slice(0, limit);
      };

      const byType = (t: "artist" | "track" | "album" | "genre") =>
        wanted === "all" || wanted === t
          ? rankMatch(snapshot.search_index.filter((it) => it.type === t))
          : [];

      return {
        query,
        artists: byType("artist"),
        tracks: byType("track"),
        albums: byType("album"),
        genres: byType("genre"),
      };
    },

    getEntityDetail: async (
      _filters: GlobalFilters,
      entityType: "artist" | "track" | "album" | "genre",
      key: string
    ): Promise<EntityDetail> => {
      return (
        snapshot.entities[`${entityType}:${key}`] ||
        snapshot.entities[`${entityType}:${key.toLowerCase()}`] ||
        fallbackEntityDetail(snapshot, entityType, key)
      );
    },

    getEntityTimelineSlice: async (
      _filters: GlobalFilters,
      opts: {
        entityType: "artist" | "track" | "album" | "genre";
        key: string;
        sliceStart: string;
        sliceEnd: string;
        includeTimeline?: boolean;
      }
    ): Promise<EntityTimelineSlice> => {
      const detail =
        snapshot.entities[`${opts.entityType}:${opts.key}`] ||
        snapshot.entities[`${opts.entityType}:${opts.key.toLowerCase()}`] ||
        fallbackEntityDetail(snapshot, opts.entityType, opts.key);

      const sliced = (detail.timeline || []).filter(
        (b) => b.end_date >= opts.sliceStart && b.start_date <= opts.sliceEnd
      );
      const plays = sliced.reduce((acc, b) => acc + b.plays, 0);
      const hours = Math.round(sliced.reduce((acc, b) => acc + b.hours, 0) * 100) / 100;
      let peak = sliced[0] || null;
      for (const b of sliced) {
        if (!peak || b.plays > peak.plays) peak = b;
      }
      const share = detail.plays > 0 ? Math.min(1, plays / detail.plays) : 0;
      return {
        entity_type: opts.entityType,
        key: opts.key,
        slice_start: opts.sliceStart,
        slice_end: opts.sliceEnd,
        granularity: detail.timeline_granularity || "month",
        plays,
        hours,
        skip_rate: detail.skip_rate,
        shuffle_rate: detail.shuffle_rate,
        peak_key: peak?.bucket_key ?? null,
        peak_label: peak?.label ?? null,
        peak_plays: peak?.plays ?? 0,
        children_type: detail.children_type,
        top_children: (detail.top_children || []).map((c) => ({
          ...c,
          plays: Math.max(1, Math.round(c.plays * share)),
          hours: Math.round(c.hours * share * 100) / 100,
        })),
        timeline: opts.includeTimeline === false ? [] : sliced,
      };
    },

    getEntityExternalInfo: async (opts: {
      entityType: "artist" | "track" | "album" | "genre";
      key: string;
      title: string;
      subtitle?: string;
    }): Promise<EntityExternalInfo> => {
      const params = new URLSearchParams({
        entity_type: opts.entityType,
        key: opts.key,
        title: opts.title,
      });
      if (opts.subtitle) params.set("subtitle", opts.subtitle);
      try {
        const res = await fetch(`/api/entity/info?${params.toString()}`);
        if (res.ok && res.headers.get("content-type")?.includes("application/json")) {
          return (await res.json()) as EntityExternalInfo;
        }
      } catch {
        // Offline / local preview fallback
      }
      return {
        entity_type: opts.entityType,
        entity_key: opts.key,
        title: opts.title,
        summary: null,
        short_description: null,
        origin: null,
        active_years: null,
        artist_type: null,
        similar_artists: [],
        listeners: null,
        sources: [],
        links: { wikipedia: null, spotify: null, musicbrainz: null, lastfm: null },
        cached: false,
        offline_fallback: true,
        fetched_at: new Date().toISOString(),
      };
    },

    getGraphAudioPreview: async (opts: {
      entityType: "artist" | "track" | "genre";
      key: string;
      title: string;
      subtitle?: string;
    }): Promise<GraphAudioPreview> => {
      const params = new URLSearchParams({
        entity_type: opts.entityType,
        key: opts.key,
        title: opts.title,
      });
      if (opts.subtitle) params.set("subtitle", opts.subtitle);
      try {
        const res = await fetch(`/api/graph/preview?${params.toString()}`);
        if (res.ok && res.headers.get("content-type")?.includes("application/json")) {
          return (await res.json()) as GraphAudioPreview;
        }
      } catch {
        // Offline / local preview fallback
      }
      return {
        entity_type: opts.entityType,
        entity_key: opts.key,
        preview_url: null,
        track_title: null,
        artist_name: opts.entityType === "artist" ? opts.title : opts.subtitle || null,
        album_name: null,
        album_image_url: null,
        duration_sec: null,
        explicit: false,
        spotify_url: null,
        deezer_url: null,
        source: null,
        cached: false,
      };
    },

    getSettings: async (): Promise<{ settings: PublicSettings }> => ({
      settings: {
        spotify_client_id: { configured: true, preview: "", managed_by_server: true },
        spotify_client_secret: { configured: false, preview: "", managed_by_server: false },
        lastfm_api_key: { configured: false, preview: "", managed_by_server: false },
      },
    }),

    saveSettings: async (): Promise<{ settings: PublicSettings }> => rejectReadOnly(),

    getEnrichmentStatus: async (): Promise<EnrichmentStatus> => snapshot.enrichment,

    startEnrichment: async (): Promise<EnrichmentStatus> => rejectReadOnly(),

    stopEnrichment: async (): Promise<EnrichmentStatus> => rejectReadOnly(),

    getTaxonomy: async (): Promise<TaxonomyResponse> => snapshot.taxonomy,

    saveTaxonomy: async (): Promise<{
      overrides: TaxonomyResponse["overrides"];
      broad_genres: string[];
      data_version?: number;
    }> => rejectReadOnly(),

    getSpotifyStatus: async (): Promise<SpotifyConnectionStatus> => snapshot.spotify_status,

    startSpotifyAuth: async (_origin: string): Promise<SpotifyAuthStartResponse> => rejectReadOnly(),

    refreshSpotifyAuth: async (): Promise<SpotifyConnectionStatus> => rejectReadOnly(),

    disconnectSpotify: async (): Promise<SpotifyConnectionStatus> => rejectReadOnly(),

    getSpotifyLiveOverview: async (timeRange: SpotifyTimeRange): Promise<SpotifyLiveOverview> =>
      snapshot.spotify_live.overview[timeRange] || snapshot.spotify_live.overview.long_term,

    getSpotifyLiveGenres: async (): Promise<SpotifyLiveGenreTimelineResponse> =>
      snapshot.spotify_live.genres,

    getSpotifyLiveGraph: async (): Promise<SpotifyLiveGraphResponse> =>
      snapshot.spotify_live.graph,

    getSpotifyLiveHabits: async (): Promise<SpotifyLiveHabitsResponse> =>
      snapshot.spotify_live.habits,

    getHomeRecent: async (opts: { source?: ListeningSourceMode }): Promise<HomeRecentResponse> =>
      opts.source === "export" ? snapshot.home.export : snapshot.home.live,

    getRecommendations: async (opts: {
      source?: ListeningSourceMode;
    }): Promise<RecommendationsResponse> => {
      const base = opts.source === "export" ? snapshot.recommendations.export : snapshot.recommendations.live;
      const fb = readFeedback(storage);
      const dismissedSet = new Set(fb.dismissed);

      const filterShelfItems = (items: RecommendationItem[]) =>
        items
          .filter((it) => !dismissedSet.has(it.item_key))
          .map((it) => ({
            ...it,
            is_saved: Boolean(fb.saved[it.item_key]),
          }));

      return {
        ...base,
        saved_count: Object.keys(fb.saved).length,
        dismissed_count: fb.dismissed.length,
        shelves: {
          vibe: { ...base.shelves.vibe, items: filterShelfItems(base.shelves.vibe.items) },
          wildcard: { ...base.shelves.wildcard, items: filterShelfItems(base.shelves.wildcard.items) },
          throwback: { ...base.shelves.throwback, items: filterShelfItems(base.shelves.throwback.items) },
        },
      };
    },

    getSavedRecommendations: async (): Promise<{ items: RecommendationItem[] }> => {
      const fb = readFeedback(storage);
      return {
        items: Object.values(fb.saved).map((it) => ({ ...it, is_saved: true })),
      };
    },

    saveRecommendationFeedback: async (
      item: RecommendationItem,
      action: "saved" | "dismissed"
    ): Promise<{ item_key: string; action: string; created_at: string }> => {
      const fb = readFeedback(storage);
      const createdAt = new Date().toISOString();
      if (action === "saved") {
        fb.saved[item.item_key] = { ...item, is_saved: true, created_at: createdAt };
        fb.dismissed = fb.dismissed.filter((k) => k !== item.item_key);
      } else {
        delete fb.saved[item.item_key];
        if (!fb.dismissed.includes(item.item_key)) {
          fb.dismissed.push(item.item_key);
        }
      }
      writeFeedback(storage, fb);
      return { item_key: item.item_key, action, created_at: createdAt };
    },

    deleteRecommendationFeedback: async (
      itemKey: string
    ): Promise<{ item_key: string; deleted: boolean }> => {
      const fb = readFeedback(storage);
      const had = Boolean(fb.saved[itemKey]) || fb.dismissed.includes(itemKey);
      delete fb.saved[itemKey];
      fb.dismissed = fb.dismissed.filter((k) => k !== itemKey);
      writeFeedback(storage, fb);
      return { item_key: itemKey, deleted: had };
    },

    clearDismissedRecommendations: async (): Promise<{ cleared: number }> => {
      const fb = readFeedback(storage);
      const cleared = fb.dismissed.length;
      fb.dismissed = [];
      writeFeedback(storage, fb);
      return { cleared };
    },
  };
}

let cachedTransportPromise: Promise<ReturnType<typeof createDemoTransport>> | null = null;

export function getDemoTransport(): Promise<ReturnType<typeof createDemoTransport>> {
  if (!cachedTransportPromise) {
    cachedTransportPromise = (async () => {
      const res = await fetch("/demo/snapshot.json");
      if (!res.ok) {
        throw new Error(`Failed to load Demo Mode snapshot (HTTP ${res.status}).`);
      }
      const snapshot = (await res.json()) as DemoSnapshot;
      return createDemoTransport(snapshot);
    })();
  }
  return cachedTransportPromise;
}
