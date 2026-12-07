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
  datasets?: Dataset[];
  dataset_snapshots?: Record<string, string>;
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
    genres_by_key?: Record<string, SpotifyLiveGenreTimelineResponse>;
    graph: SpotifyLiveGraphResponse;
    graphs?: Record<string, SpotifyLiveGraphResponse>;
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

const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function hashSeed(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function createSeededRng(seedStr: string): () => number {
  let a = hashSeed(seedStr) || 1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function titleCaseLabel(raw: string): string {
  return raw
    .trim()
    .split(/\s+/)
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ""))
    .join(" ");
}

function daysInMonth(year: number, month1Based: number): number {
  return new Date(Date.UTC(year, month1Based, 0)).getUTCDate();
}

function buildSeededEntityDetail(
  snapshot: DemoSnapshot,
  entityType: "artist" | "track" | "album" | "genre",
  key: string
): EntityDetail {
  const keyLower = key.toLowerCase();
  const rng = createSeededRng(`${entityType}:${keyLower}`);

  const searchMatch = snapshot.search_index.find(
    (item) => item.type === entityType && item.key.toLowerCase() === keyLower
  );

  // Also check graph nodes so Focus View clicks on un-cached tracks/genres get exact labels & art
  let graphNodeMatch: {
    label: string;
    sublabel: string;
    plays: number;
    hours: number;
    primary_genre: string;
    genres: string[];
    image_url: string | null;
  } | null = null;
  const allGraphs = [
    ...Object.values(snapshot.graphs || {}),
    ...Object.values(snapshot.spotify_live?.graphs || {}),
  ];
  for (const g of allGraphs) {
    if (!g || g.node_type !== entityType) continue;
    const found = (g.nodes || []).find((n) => n.id.toLowerCase() === keyLower);
    if (found) {
      graphNodeMatch = found;
      break;
    }
  }

  let parsedTitle = searchMatch?.name || graphNodeMatch?.label || "";
  let parsedSubtitle = searchMatch?.subtitle || graphNodeMatch?.sublabel || "";
  if (!parsedTitle) {
    if (key.includes(":::")) {
      const [partA, partB] = key.split(":::", 2);
      parsedTitle = titleCaseLabel(partB || partA);
      parsedSubtitle = parsedSubtitle || titleCaseLabel(partA);
    } else {
      parsedTitle = titleCaseLabel(key);
    }
  }
  if (!parsedSubtitle) {
    parsedSubtitle = entityType === "genre" ? "Subgenre" : titleCaseLabel(entityType);
  }

  // Build monthly timeline spanning dataset years (2020-01 .. 2026-06) with 1-2 seeded era peaks
  const minYm = (snapshot.dataset?.min_ts || "2020-01-01").slice(0, 7);
  const maxYm = (snapshot.dataset?.max_ts || "2026-06-30").slice(0, 7);
  const [startY, startM] = minYm.split("-").map((x) => Number(x) || 2020);
  const [endY, endM] = maxYm.split("-").map((x) => Number(x) || 2026);
  const months: { y: number; m: number }[] = [];
  for (let y = startY; y <= endY; y++) {
    const m0 = y === startY ? Math.max(1, startM) : 1;
    const m1 = y === endY ? Math.min(12, endM) : 12;
    for (let m = m0; m <= m1; m++) {
      months.push({ y, m });
    }
  }

  const targetPlays = Math.max(
    18,
    Math.round(searchMatch?.plays || graphNodeMatch?.plays || 45 + rng() * 190)
  );
  const avgMinPerPlay = 3.2 + rng() * 1.4;
  const peakIdx1 = Math.floor(rng() * Math.max(1, months.length));
  const peakIdx2 = Math.floor(rng() * Math.max(1, months.length));
  const spread1 = 3.5 + rng() * 8;
  const spread2 = 2.5 + rng() * 6;
  const activeStartIdx = Math.floor(rng() * Math.max(1, Math.floor(months.length * 0.35)));

  const weights = months.map((_, i) => {
    if (i < activeStartIdx && rng() > 0.25) return 0;
    const d1 = (i - peakIdx1) / spread1;
    const d2 = (i - peakIdx2) / spread2;
    const wave = Math.exp(-0.5 * d1 * d1) + 0.55 * Math.exp(-0.5 * d2 * d2);
    const noise = 0.2 + rng() * 0.6;
    return wave * noise;
  });
  const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;

  const timeline = months.map(({ y, m }, idx) => {
    const ym = `${y}-${String(m).padStart(2, "0")}`;
    const shortYear = String(y).slice(2);
    const lastDay = daysInMonth(y, m);
    const plays = Math.round((weights[idx] / totalWeight) * targetPlays);
    const hours = Math.round(((plays * avgMinPerPlay) / 60) * 100) / 100;
    return {
      bucket_key: ym,
      year_month: ym,
      label: `${MONTH_SHORT[m - 1]} ${y}`,
      short_label: `${MONTH_SHORT[m - 1]} ${shortYear}`,
      start_date: `${ym}-01`,
      end_date: `${ym}-${String(lastDay).padStart(2, "0")}`,
      plays,
      hours,
    };
  });

  // Ensure at least the peak bucket has plays > 0
  if (timeline.length > 0 && timeline.every((b) => b.plays === 0)) {
    const pick = timeline[Math.min(peakIdx1, timeline.length - 1)];
    pick.plays = targetPlays;
    pick.hours = Math.round(((targetPlays * avgMinPerPlay) / 60) * 100) / 100;
  }

  const totalPlays = timeline.reduce((a, b) => a + b.plays, 0);
  const totalHours = Math.round(timeline.reduce((a, b) => a + b.hours, 0) * 100) / 100;
  let peakBucket = timeline[0] || null;
  let firstBucket = timeline[0] || null;
  let lastBucket = timeline[timeline.length - 1] || null;
  for (const b of timeline) {
    if (b.plays > 0) {
      if (!firstBucket || firstBucket.plays === 0) firstBucket = b;
      lastBucket = b;
    }
    if (!peakBucket || b.plays > peakBucket.plays) peakBucket = b;
  }

  const primaryGenre =
    entityType === "genre"
      ? parsedTitle
      : graphNodeMatch?.primary_genre ||
        (entityType === "artist" ? parsedSubtitle : "Indie & Alternative");

  const childrenType: "artist" | "track" = entityType === "genre" ? "artist" : "track";
  const candidateChildren = snapshot.search_index.filter((it) => {
    if (it.type !== childrenType) return false;
    if (entityType === "artist" || entityType === "album") {
      return it.subtitle.toLowerCase() === parsedSubtitle.toLowerCase() || it.subtitle.toLowerCase() === parsedTitle.toLowerCase();
    }
    if (entityType === "genre") {
      return it.subtitle.toLowerCase() === keyLower;
    }
    return false;
  });
  const poolChildren =
    candidateChildren.length > 0
      ? candidateChildren
      : snapshot.search_index.filter((it) => it.type === childrenType);

  const pickedChildren: { key: string; name: string; plays: number; hours: number }[] = [];
  if (entityType !== "track" && poolChildren.length > 0) {
    const startOffset = Math.floor(rng() * poolChildren.length);
    const count = Math.min(5, poolChildren.length);
    for (let i = 0; i < count; i++) {
      const it = poolChildren[(startOffset + i) % poolChildren.length];
      const frac = Math.max(0.08, 0.34 - i * 0.06);
      const cp = Math.max(1, Math.round(totalPlays * frac));
      pickedChildren.push({
        key: it.key,
        name: it.name,
        plays: cp,
        hours: Math.round(((cp * avgMinPerPlay) / 60) * 100) / 100,
      });
    }
  }

  const neighborType = entityType === "track" ? "track" : "artist";
  const neighborPool = snapshot.search_index.filter(
    (it) => it.type === neighborType && it.key.toLowerCase() !== keyLower
  );
  const fallbackNeighborPool =
    neighborPool.length > 0 ? neighborPool : snapshot.search_index.filter((it) => it.key.toLowerCase() !== keyLower);
  const neighbors: { key: string; name: string; subtitle: string; weight: number }[] = [];
  if (fallbackNeighborPool.length > 0) {
    const startOffset = Math.floor(rng() * fallbackNeighborPool.length);
    const count = Math.min(5, fallbackNeighborPool.length);
    for (let i = 0; i < count; i++) {
      const it = fallbackNeighborPool[(startOffset + i) % fallbackNeighborPool.length];
      neighbors.push({
        key: it.key,
        name: it.name,
        subtitle: it.subtitle,
        weight: Math.max(2, Math.round(14 - i * 2 + rng() * 4)),
      });
    }
  }

  const fallbackImage =
    searchMatch?.image_url ??
    graphNodeMatch?.image_url ??
    (entityType === "genre"
      ? null
      : `/api/artwork/image?type=${encodeURIComponent(entityType)}&name=${encodeURIComponent(parsedTitle)}${
          entityType !== "artist" && parsedSubtitle ? `&artist=${encodeURIComponent(parsedSubtitle)}` : ""
        }`);

  return {
    entity_type: entityType,
    key,
    title: parsedTitle,
    subtitle: parsedSubtitle,
    image_url: fallbackImage,
    release_year: null,
    popularity: Math.round(45 + rng() * 40),
    primary_genre: primaryGenre,
    broad_genres: [primaryGenre],
    raw_genres: graphNodeMatch?.genres || (entityType === "genre" ? [key] : []),
    plays: totalPlays,
    hours: totalHours,
    first_played: firstBucket?.start_date ?? snapshot.dataset.min_ts,
    last_played: lastBucket?.end_date ?? snapshot.dataset.max_ts,
    peak_month: peakBucket?.year_month ?? null,
    peak_label: peakBucket?.label ?? null,
    peak_month_plays: peakBucket?.plays ?? 0,
    skip_rate: Math.round((0.05 + rng() * 0.14) * 100) / 100,
    shuffle_rate: Math.round((0.15 + rng() * 0.25) * 100) / 100,
    timeline_granularity: "month",
    timeline,
    children_type: childrenType,
    top_children: pickedChildren,
    neighbors,
  };
}

const LIVE_WINDOW_LABELS = {
  longTerm: "Last 12 Months",
  mediumTerm: "Last 6 Months",
  shortTerm: "Last 4 Weeks",
} as const;

function resolveEntityDetail(
  snapshot: DemoSnapshot,
  entityType: "artist" | "track" | "album" | "genre",
  key: string
): EntityDetail {
  return (
    snapshot.entities[`${entityType}:${key}`] ||
    snapshot.entities[`${entityType}:${key.toLowerCase()}`] ||
    buildSeededEntityDetail(snapshot, entityType, key)
  );
}

function sliceTimelineBuckets(
  timeline: EntityDetail["timeline"],
  startDate: string,
  endDate: string
): EntityDetail["timeline"] {
  return (timeline || []).filter((b) => b.end_date >= startDate && b.start_date <= endDate);
}

function normalizeTimelineRows(
  rows: Record<string, string | number>[],
  series: string[],
  asShare: boolean,
  decimals: 1 | 2,
  includeTotal: boolean
): { rows: Record<string, string | number>[]; shareByPeriod: Map<string, Record<string, number>> } {
  const factor = decimals === 1 ? 10 : 100;
  const pctFactor = factor * 100;
  const shareByPeriod = new Map<string, Record<string, number>>();

  const nextRows = rows.map((row) => {
    const period = String(row.period);
    const next: Record<string, string | number> = { period };
    let rowSum = 0;
    for (const g of series) {
      rowSum += Number(row[g] || 0);
    }
    const periodShares: Record<string, number> = {};
    for (const g of series) {
      const rawVal = Number(row[g] || 0);
      const sharePct = rowSum > 0 ? Math.round((rawVal / rowSum) * pctFactor) / factor : 0;
      periodShares[g] = sharePct;
      next[g] = asShare ? sharePct : Math.round(rawVal * factor) / factor;
    }
    shareByPeriod.set(period, periodShares);
    if (includeTotal) {
      next._total = Math.round(rowSum * factor) / factor;
    }
    return next;
  });

  return { rows: nextRows, shareByPeriod };
}

function getSubgenresForBroad(
  snapshot: DemoSnapshot,
  parent: string,
  candidateSeries?: string[]
): Set<string> {
  const allowedTags = new Set<string>();
  const directParentTags = new Set<string>();
  for (const [tag, broad] of Object.entries(snapshot.taxonomy?.overrides?.tag_to_broad || {})) {
    if (broad === parent) allowedTags.add(tag.toLowerCase());
  }
  const tagCounts = new Map<string, Map<string, number>>();
  for (const a of snapshot.taxonomy?.artists || []) {
    const primary = a.primary_broad_genre;
    if (!primary) continue;
    for (const raw of a.raw_genres || []) {
      const key = raw.toLowerCase();
      if (primary === parent) directParentTags.add(key);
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
  if (candidateSeries && candidateSeries.length > 0) {
    const hasMatch = candidateSeries.some((s) => allowedTags.has(s.toLowerCase()));
    if (!hasMatch && directParentTags.size > 0) {
      return directParentTags;
    }
  } else if (allowedTags.size === 0 && directParentTags.size > 0) {
    return directParentTags;
  }
  return allowedTags;
}

function filterGraphResponse<T extends GraphResponse>(
  base: T,
  opts: {
    topN?: number;
    minPlays?: number;
    minEdgeWeight?: number;
    maxEdgesPerNode?: number;
  }
): T {
  const minPlays = opts.minPlays ?? 0;
  const topN = opts.topN && opts.topN > 0 ? opts.topN : base.nodes.length;
  const minEdgeWeight = opts.minEdgeWeight ?? 0;
  const maxEdgesPerNode = opts.maxEdgesPerNode && opts.maxEdgesPerNode > 0 ? opts.maxEdgesPerNode : 12;

  const eligibleNodes = [...base.nodes]
    .filter((n) => n.plays >= minPlays)
    .sort((a, b) => b.plays - a.plays)
    .slice(0, topN);
  const nodeIdSet = new Set(eligibleNodes.map((n) => n.id));

  const sortedEdges = [...base.edges]
    .filter((e) => nodeIdSet.has(e.source) && nodeIdSet.has(e.target) && e.weight >= minEdgeWeight)
    .sort((a, b) => b.weight - a.weight);

  const perNodeCount = new Map<string, number>();
  const keptEdges = [];
  for (const e of sortedEdges) {
    const sc = perNodeCount.get(e.source) || 0;
    const tc = perNodeCount.get(e.target) || 0;
    if (sc >= maxEdgesPerNode || tc >= maxEdgesPerNode) continue;
    keptEdges.push(e);
    perNodeCount.set(e.source, sc + 1);
    perNodeCount.set(e.target, tc + 1);
  }

  const degreeMap = new Map<string, number>();
  for (const e of keptEdges) {
    degreeMap.set(e.source, (degreeMap.get(e.source) || 0) + 1);
    degreeMap.set(e.target, (degreeMap.get(e.target) || 0) + 1);
  }

  const nextNodes = eligibleNodes.map((n) => ({
    ...n,
    degree: degreeMap.get(n.id) || 0,
  }));

  const communityCounts = new Map<number, number>();
  for (const n of nextNodes) {
    communityCounts.set(n.community, (communityCounts.get(n.community) || 0) + 1);
  }
  const nextCommunities = (base.communities || [])
    .filter((c) => (communityCounts.get(c.id) || 0) > 0)
    .map((c) => ({
      ...c,
      size: communityCounts.get(c.id) || 0,
    }));

  return {
    ...base,
    nodes: nextNodes,
    edges: keptEdges,
    communities: nextCommunities,
    stats: {
      ...base.stats,
      node_count: nextNodes.length,
      edge_count: keptEdges.length,
      community_count: nextCommunities.length,
    },
  };
}

export type DemoSnapshotLoader = (datasetId: number, url: string) => Promise<DemoSnapshot | null>;

async function defaultSnapshotLoader(_datasetId: number, url: string): Promise<DemoSnapshot | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    return (await res.json()) as DemoSnapshot;
  } catch {
    return null;
  }
}

export function createDemoTransport(
  primarySnapshot: DemoSnapshot,
  storage: StorageLike | null = typeof window !== "undefined" ? window.localStorage : null,
  loadDatasetSnapshot: DemoSnapshotLoader = defaultSnapshotLoader
) {
  const snapshotCache = new Map<number, DemoSnapshot>([[primarySnapshot.dataset.id, primarySnapshot]]);
  const inFlightLoads = new Map<number, Promise<DemoSnapshot>>();
  let activeDatasetId = primarySnapshot.dataset.id;

  const snapFor = async (datasetId?: number): Promise<DemoSnapshot> => {
    const targetId = datasetId ?? activeDatasetId;
    if (datasetId !== undefined) {
      activeDatasetId = datasetId;
    }
    const cached = snapshotCache.get(targetId);
    if (cached) return cached;

    const existing = inFlightLoads.get(targetId);
    if (existing) return existing;

    const url = primarySnapshot.dataset_snapshots?.[String(targetId)];
    if (!url) return primarySnapshot;

    const promise = loadDatasetSnapshot(targetId, url)
      .then((loaded) => {
        if (loaded) {
          snapshotCache.set(targetId, loaded);
          return loaded;
        }
        return primarySnapshot;
      })
      .catch(() => primarySnapshot)
      .finally(() => {
        inFlightLoads.delete(targetId);
      });

    inFlightLoads.set(targetId, promise);
    return promise;
  };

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
      datasets:
        primarySnapshot.datasets && primarySnapshot.datasets.length > 0
          ? primarySnapshot.datasets
          : [primarySnapshot.dataset],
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
      const snapshot = await snapFor(filters.datasetId);
      if (filters.startDate && filters.startDate >= "2025-07-01" && snapshot.overview_12m) {
        return snapshot.overview_12m;
      }
      return snapshot.overview;
    },

    getRankings: async (
      filters: GlobalFilters,
      opts: {
        entity: "tracks" | "artists" | "albums";
        metric: string;
        spanPenalty: number;
        minPlays: number;
        limit?: number;
      }
    ): Promise<RankingsResponse> => {
      const snapshot = await snapFor(filters.datasetId);
      const base =
        snapshot.rankings[`${opts.entity}:${opts.metric}`] ||
        snapshot.rankings[`${opts.entity}:plays`] ||
        snapshot.rankings[`${opts.entity}:hours`] ||
        Object.values(snapshot.rankings)[0];
      if (!base) return base;
      const minPlays = opts.minPlays ?? 0;
      let eligible = (base.items || []).filter((it) => it.plays >= minPlays);
      const clampedPenalty = Math.max(0, Math.min(1.2, opts.spanPenalty ?? base.span_penalty));
      if (opts.metric === "intensity" && Math.abs(clampedPenalty - base.span_penalty) > 1e-6) {
        eligible = eligible
          .map((it) => {
            const spanMonths = Math.max(1, (it.span_days || 30) / 30);
            const score = Math.round((it.plays / Math.pow(spanMonths, clampedPenalty)) * 100) / 100;
            return { ...it, score };
          })
          .sort((a, b) => b.score - a.score || b.plays - a.plays);
      }
      const limit = opts.limit && opts.limit > 0 ? opts.limit : eligible.length;
      const items = eligible.slice(0, limit).map((it, idx) => ({ ...it, rank: idx + 1 }));
      return {
        ...base,
        span_penalty: clampedPenalty,
        total_candidates: eligible.length,
        items,
      };
    },

    getGenreTimeline: async (
      filters: GlobalFilters,
      opts: {
        granularity: "month" | "quarter" | "year";
        level: "broad" | "subgenre";
        parentGenre?: string;
        topN: number;
        valueMode: "hours" | "plays" | "share";
        includeUnclassified: boolean;
      }
    ): Promise<GenreTimelineResponse> => {
      const snapshot = await snapFor(filters.datasetId);
      const base =
        snapshot.genre_timelines[`${opts.granularity}:${opts.level}:${opts.valueMode}`] ||
        snapshot.genre_timelines[`${opts.granularity}:broad:${opts.valueMode}`] ||
        snapshot.genre_timelines["quarter:broad:hours"] ||
        Object.values(snapshot.genre_timelines)[0];
      if (!base) return base;

      const topN = opts.topN && opts.topN > 0 ? opts.topN : 10;
      const isDrilldown = opts.level === "subgenre" && Boolean(opts.parentGenre);
      let candidateSeries = base.series.filter(
        (s) => s !== "Other" && (opts.includeUnclassified || s !== "Unclassified")
      );
      if (isDrilldown && opts.parentGenre) {
        const allowedTags = getSubgenresForBroad(snapshot, opts.parentGenre, candidateSeries);
        candidateSeries = candidateSeries.filter((s) => allowedTags.has(s.toLowerCase()));
      }

      const matchingSeries = candidateSeries.slice(0, topN);
      const matchingSet = new Set(matchingSeries);
      const filteredSummaryRaw = base.summary.filter((item) => matchingSet.has(item.genre));
      const sumTotal = filteredSummaryRaw.reduce((acc, item) => acc + (Number(item.value) || 0), 0);
      const filteredSummary = filteredSummaryRaw.map((item) => ({
        ...item,
        share: sumTotal > 0 ? Math.round((item.value / sumTotal) * 10000) / 100 : 0,
      }));
      const { rows: filteredTimeline } = normalizeTimelineRows(
        base.timeline,
        matchingSeries,
        opts.valueMode === "share",
        2,
        true
      );

      return {
        ...base,
        parent_genre: isDrilldown ? opts.parentGenre ?? null : null,
        series: matchingSeries,
        summary: filteredSummary,
        timeline: filteredTimeline,
      };
    },

    getHabits: async (filters: GlobalFilters): Promise<HabitsResponse> => {
      const snapshot = await snapFor(filters.datasetId);
      return snapshot.habits;
    },

    getTimeMachine: async (
      datasetId: number,
      opts: {
        entity: TimeMachineEntity;
        granularity: TimeMachineGranularity;
        metric: TimeMachineMetric;
      }
    ): Promise<TimeMachineResponse> => {
      const snapshot = await snapFor(datasetId);
      return (
        snapshot.time_machine[`${opts.entity}:${opts.granularity}:${opts.metric}`] ||
        snapshot.time_machine[`${opts.entity}:${opts.granularity}:hours`] ||
        snapshot.time_machine[`track:${opts.granularity}:hours`] ||
        Object.values(snapshot.time_machine)[0]
      );
    },

    getGraph: async (
      filters: GlobalFilters,
      opts: {
        nodeType: "artist" | "track" | "genre";
        edgeMode: GraphEdgeMode;
        intentMode?: GraphIntentMode;
        topN?: number;
        minPlays?: number;
        minEdgeWeight?: number;
        sessionGapMinutes?: number;
        maxEdgesPerNode?: number;
        overrideStartDate?: string;
        overrideEndDate?: string;
      }
    ): Promise<GraphResponse> => {
      const snapshot = await snapFor(filters.datasetId);
      const normEdge = opts.edgeMode === "session" ? "transition" : opts.edgeMode;
      const intent = opts.intentMode ?? "deliberate";
      const base =
        snapshot.graphs[`${opts.nodeType}:${normEdge}:${intent}`] ||
        snapshot.graphs[`${opts.nodeType}:${normEdge}:deliberate`] ||
        snapshot.graphs[`${opts.nodeType}:era:deliberate`] ||
        snapshot.graphs["artist:genre:deliberate"] ||
        Object.values(snapshot.graphs)[0];

      if (!base) return base;

      let working: GraphResponse = base;
      if (opts.overrideStartDate || opts.overrideEndDate) {
        const startDate = opts.overrideStartDate || (snapshot.dataset.min_ts || "2020-01-01").slice(0, 10);
        const endDate = opts.overrideEndDate || (snapshot.dataset.max_ts || "2026-06-30").slice(0, 10);
        const startYear = Number(startDate.slice(0, 4)) || 2000;
        const endYear = Number(endDate.slice(0, 4)) || 2099;

        const yearNodes = [];
        for (const n of base.nodes) {
          if (n.last_year < startYear || n.first_year > endYear) continue;
          const detail =
            snapshot.entities[`${base.node_type}:${n.id}`] ||
            snapshot.entities[`${base.node_type}:${n.id.toLowerCase()}`];
          if (detail && detail.timeline && detail.timeline.length > 0) {
            const sliced = sliceTimelineBuckets(detail.timeline, startDate, endDate);
            const slicePlays = sliced.reduce((acc, b) => acc + b.plays, 0);
            const sliceHours = Math.round(sliced.reduce((acc, b) => acc + b.hours, 0) * 100) / 100;
            if (slicePlays <= 0) continue;
            yearNodes.push({ ...n, plays: slicePlays, hours: sliceHours });
          } else {
            const spanYears = Math.max(1, n.last_year - n.first_year + 1);
            const approxPlays = Math.max(1, Math.round(n.plays / spanYears));
            const approxHours = Math.round((n.hours / spanYears) * 100) / 100;
            yearNodes.push({ ...n, plays: approxPlays, hours: approxHours });
          }
        }
        working = { ...base, nodes: yearNodes };
      }

      return filterGraphResponse(working, {
        topN: opts.topN,
        minPlays: opts.minPlays,
        minEdgeWeight: opts.minEdgeWeight,
        maxEdgesPerNode: opts.maxEdgesPerNode,
      });
    },

    searchEntities: async (
      datasetId: number,
      query: string,
      opts?: {
        entityType?: "all" | "artist" | "track" | "album" | "genre";
        limit?: number;
      }
    ): Promise<EntitySearchApiResponse> => {
      const snapshot = await snapFor(datasetId);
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
      filters: GlobalFilters,
      entityType: "artist" | "track" | "album" | "genre",
      key: string
    ): Promise<EntityDetail> => {
      const snapshot = await snapFor(filters.datasetId);
      return resolveEntityDetail(snapshot, entityType, key);
    },

    getEntityTimelineSlice: async (
      filters: GlobalFilters,
      opts: {
        entityType: "artist" | "track" | "album" | "genre";
        key: string;
        sliceStart: string;
        sliceEnd: string;
        includeTimeline?: boolean;
      }
    ): Promise<EntityTimelineSlice> => {
      const snapshot = await snapFor(filters.datasetId);
      const detail = resolveEntityDetail(snapshot, opts.entityType, opts.key);
      const sliced = sliceTimelineBuckets(detail.timeline, opts.sliceStart, opts.sliceEnd);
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
        top_children:
          plays <= 0 || share <= 0
            ? []
            : (detail.top_children || [])
                .map((c) => ({
                  ...c,
                  plays: Math.round(c.plays * share),
                  hours: Math.round(c.hours * share * 100) / 100,
                }))
                .filter((c) => c.plays > 0),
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
          const payload = (await res.json()) as GraphAudioPreview;
          if (payload.preview_url) return payload;
        }
      } catch {
        // Fall through to browser-side ephemeral iTunes preview lookup
      }

      // Ephemeral iTunes Search API fallback (works on local `vite preview` and when Deezer rate-limits)
      try {
        const genreSamples: Record<string, string> = {
          "indie & alternative": "Radiohead",
          electronic: "Daft Punk",
          "hip-hop & rap": "Kendrick Lamar",
          jazz: "Miles Davis",
          "r&b & soul": "Frank Ocean",
          "punk & post-punk": "Talking Heads",
          rock: "Fleetwood Mac",
          "folk & country": "Bon Iver",
          "funk & disco": "Khruangbin",
          pop: "Gorillaz",
          "experimental & avant-garde": "Bjork",
        };
        const rawQuery =
          opts.entityType === "genre"
            ? genreSamples[opts.title.trim().toLowerCase()] || opts.title
            : opts.entityType === "track" && opts.subtitle
            ? `${opts.subtitle} ${opts.title}`
            : opts.title;
        const cleanedQuery = rawQuery
          .replace(/[/:()[\]"]/g, " ")
          .replace(/\s+/g, " ")
          .trim();
        const itunesRes = await fetch(
          `https://itunes.apple.com/search?term=${encodeURIComponent(cleanedQuery)}&media=music&entity=song&limit=6`
        );
        if (itunesRes.ok) {
          const itunesData = (await itunesRes.json()) as {
            results?: {
              previewUrl?: string;
              trackName?: string;
              artistName?: string;
              collectionName?: string;
              artworkUrl100?: string;
              trackTimeMillis?: number;
              trackExplicitness?: string;
            }[];
          };
          const chosen = (itunesData.results || []).find((r) => Boolean(r.previewUrl));
          if (chosen?.previewUrl) {
            const art = chosen.artworkUrl100
              ? chosen.artworkUrl100.replace(/\/\d+x\d+bb\.(jpg|png|webp)$/i, "/600x600bb.jpg")
              : null;
            return {
              entity_type: opts.entityType,
              entity_key: opts.key,
              preview_url: chosen.previewUrl,
              track_title: chosen.trackName || opts.title,
              artist_name: chosen.artistName || (opts.entityType === "artist" ? opts.title : opts.subtitle || null),
              album_name: chosen.collectionName || null,
              album_image_url: art,
              duration_sec: chosen.trackTimeMillis ? Math.round(chosen.trackTimeMillis / 1000) : 30,
              explicit: chosen.trackExplicitness === "explicit",
              spotify_url: null,
              deezer_url: null,
              source: "itunes",
              cached: false,
            };
          }
        }
      } catch {
        // Offline fallback below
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

    getEnrichmentStatus: async (): Promise<EnrichmentStatus> => {
      const snapshot = await snapFor();
      return snapshot.enrichment;
    },

    startEnrichment: async (): Promise<EnrichmentStatus> => rejectReadOnly(),

    stopEnrichment: async (): Promise<EnrichmentStatus> => rejectReadOnly(),

    getTaxonomy: async (datasetId?: number): Promise<TaxonomyResponse> => {
      const snapshot = await snapFor(datasetId);
      return snapshot.taxonomy;
    },

    saveTaxonomy: async (): Promise<{
      overrides: TaxonomyResponse["overrides"];
      broad_genres: string[];
      data_version?: number;
    }> => rejectReadOnly(),

    getSpotifyStatus: async (): Promise<SpotifyConnectionStatus> => primarySnapshot.spotify_status,

    startSpotifyAuth: async (_origin: string): Promise<SpotifyAuthStartResponse> => rejectReadOnly(),

    refreshSpotifyAuth: async (): Promise<SpotifyConnectionStatus> => rejectReadOnly(),

    disconnectSpotify: async (): Promise<SpotifyConnectionStatus> => rejectReadOnly(),

    getSpotifyLiveOverview: async (
      timeRange: SpotifyTimeRange,
      datasetId?: number
    ): Promise<SpotifyLiveOverview> => {
      const snapshot = await snapFor(datasetId);
      return snapshot.spotify_live.overview[timeRange] || snapshot.spotify_live.overview.long_term;
    },

    getSpotifyLiveGenres: async (opts?: {
      level?: "broad" | "subgenre";
      parentGenre?: string;
      topN?: number;
      valueMode?: "share" | "score";
      includeUnclassified?: boolean;
      refresh?: boolean;
    }): Promise<SpotifyLiveGenreTimelineResponse> => {
      const snapshot = await snapFor();
      const level = opts?.level ?? "broad";
      const valueMode = opts?.valueMode ?? "share";
      const topN = opts?.topN && opts.topN > 0 ? opts.topN : 10;
      const byKey = snapshot.spotify_live.genres_by_key;
      const base =
        byKey?.[`${level}:${valueMode}`] ||
        byKey?.[`${level}:share`] ||
        byKey?.[`broad:${valueMode}`] ||
        snapshot.spotify_live.genres;

      if (!base || !base.series) return base;

      let candidateSeries = base.series.filter((s) => s !== "Other" && (opts?.includeUnclassified || s !== "Unclassified"));
      if (level === "subgenre" && opts?.parentGenre) {
        const allowedTags = getSubgenresForBroad(snapshot, opts.parentGenre, candidateSeries);
        candidateSeries = candidateSeries.filter((s) => allowedTags.has(s.toLowerCase()));
      }
      const keptSeries = candidateSeries.slice(0, topN);
      const keptSet = new Set(keptSeries);

      const { rows: nextTimeline, shareByPeriod } = normalizeTimelineRows(
        base.timeline || [],
        keptSeries,
        valueMode === "share",
        1,
        false
      );

      const keptSummaryRaw = (base.summary || []).filter((it) => keptSet.has(it.genre));
      const sumVal = keptSummaryRaw.reduce((acc, it) => acc + (Number(it.value) || 0), 0) || 1;
      const nextSummary = keptSummaryRaw.map((it) => {
        const s12 = shareByPeriod.get(LIVE_WINDOW_LABELS.longTerm)?.[it.genre] ?? it.share_12m;
        const s6 = shareByPeriod.get(LIVE_WINDOW_LABELS.mediumTerm)?.[it.genre] ?? it.share_6m;
        const s4 = shareByPeriod.get(LIVE_WINDOW_LABELS.shortTerm)?.[it.genre] ?? it.share_4w;
        return {
          ...it,
          share: Math.round(((Number(it.value) || 0) / sumVal) * 1000) / 10,
          share_12m: s12,
          share_6m: s6,
          share_4w: s4,
          delta_4w_vs_12m: Math.round((s4 - s12) * 10) / 10,
        };
      });

      const momentGenre =
        [...nextSummary].sort(
          (a, b) => b.delta_4w_vs_12m - a.delta_4w_vs_12m || b.share_4w - a.share_4w
        )[0] ?? null;

      return {
        ...base,
        level,
        parent_genre: level === "subgenre" && opts?.parentGenre ? opts.parentGenre : null,
        value_mode: valueMode,
        series: keptSeries,
        timeline: nextTimeline,
        summary: nextSummary,
        genre_of_the_moment: momentGenre,
      };
    },

    getSpotifyLiveGraph: async (opts?: {
      nodeType?: "artist" | "track" | "genre";
      edgeMode?: "session" | "era" | "genre";
      topN?: number;
      minEdgeWeight?: number;
      sessionGapMinutes?: number;
      maxEdgesPerNode?: number;
      refresh?: boolean;
    }): Promise<SpotifyLiveGraphResponse> => {
      const snapshot = await snapFor();
      const nodeType = opts?.nodeType ?? "artist";
      const edgeMode = opts?.edgeMode === "session" ? "genre" : opts?.edgeMode ?? "genre";
      const liveGraphs = snapshot.spotify_live.graphs;
      const base =
        liveGraphs?.[`${nodeType}:${edgeMode}`] ||
        liveGraphs?.[`${nodeType}:era`] ||
        liveGraphs?.[`${nodeType}:genre`] ||
        snapshot.spotify_live.graph;
      if (!opts || !base?.nodes) return base;
      return filterGraphResponse(base, {
        topN: opts.topN,
        minEdgeWeight: opts.minEdgeWeight,
        maxEdgesPerNode: opts.maxEdgesPerNode,
      });
    },

    getSpotifyLiveHabits: async (datasetId?: number): Promise<SpotifyLiveHabitsResponse> => {
      const snapshot = await snapFor(datasetId);
      return snapshot.spotify_live.habits;
    },

    getHomeRecent: async (opts: {
      datasetId?: number;
      source?: ListeningSourceMode;
    }): Promise<HomeRecentResponse> => {
      const snapshot = await snapFor(opts.datasetId);
      return opts.source === "export" ? snapshot.home.export : snapshot.home.live;
    },

    getRecommendations: async (opts: {
      datasetId?: number;
      source?: ListeningSourceMode;
      allowKnownDeepCuts?: boolean;
      wildcardGenre?: string;
      throwbackGenre?: string;
      seedOffset?: number;
      refresh?: boolean;
    }): Promise<RecommendationsResponse> => {
      const snapshot = await snapFor(opts.datasetId);
      const base = opts.source === "export" ? snapshot.recommendations.export : snapshot.recommendations.live;
      const fb = readFeedback(storage);
      const dismissedSet = new Set(fb.dismissed);
      const allowDeepCuts = Boolean(opts.allowKnownDeepCuts);
      const seedOffset = Math.max(0, Math.floor(opts.seedOffset ?? 0));

      const rotateBySeed = (items: RecommendationItem[], stepMultiplier: number): RecommendationItem[] => {
        if (items.length <= 1 || seedOffset === 0) return items;
        const shift = (seedOffset * stepMultiplier) % items.length;
        return shift === 0 ? items : [...items.slice(shift), ...items.slice(0, shift)];
      };

      const filterShelfItems = (
        items: RecommendationItem[],
        optsShelf: { genreFilter?: string; allowDeep?: boolean; step: number }
      ) => {
        let filtered = items.filter((it) => !dismissedSet.has(it.item_key));
        if (optsShelf.allowDeep === false) {
          filtered = filtered.filter((it) => it.novelty !== "deep_cut");
        } else if (optsShelf.allowDeep === true) {
          // Interleave deep cuts into the top visible slots so toggling the checkbox is immediately obvious
          const deepCuts = filtered.filter((it) => it.novelty === "deep_cut");
          const fresh = filtered.filter((it) => it.novelty !== "deep_cut");
          if (deepCuts.length > 0) {
            const merged: RecommendationItem[] = [];
            let fi = 0;
            let di = 0;
            while (fi < fresh.length || di < deepCuts.length) {
              if (fi < fresh.length) merged.push(fresh[fi++]);
              if (di < deepCuts.length) merged.push(deepCuts[di++]);
            }
            filtered = merged;
          }
        }
        if (optsShelf.genreFilter) {
          const wanted = optsShelf.genreFilter.toLowerCase();
          const byGenre = filtered.filter((it) => (it.genre || "").toLowerCase() === wanted);
          if (byGenre.length > 0) {
            filtered = byGenre;
          }
        }
        return rotateBySeed(filtered, optsShelf.step).map((it) => ({
          ...it,
          is_saved: Boolean(fb.saved[it.item_key]),
        }));
      };

      const activeWildcardGenre = opts.wildcardGenre || base.shelves.wildcard.active_genre;
      const activeThrowbackGenre = opts.throwbackGenre || base.shelves.throwback.active_genre;

      return {
        ...base,
        seed_offset: seedOffset,
        allow_known_deep_cuts: allowDeepCuts,
        saved_count: Object.keys(fb.saved).length,
        dismissed_count: fb.dismissed.length,
        shelves: {
          vibe: {
            ...base.shelves.vibe,
            items: filterShelfItems(base.shelves.vibe.items, {
              allowDeep: allowDeepCuts,
              step: 2,
            }),
          },
          wildcard: {
            ...base.shelves.wildcard,
            active_genre: activeWildcardGenre,
            items: filterShelfItems(base.shelves.wildcard.items, {
              genreFilter: activeWildcardGenre,
              step: 1,
            }),
          },
          throwback: {
            ...base.shelves.throwback,
            active_genre: activeThrowbackGenre,
            items: filterShelfItems(base.shelves.throwback.items, {
              genreFilter: activeThrowbackGenre,
              step: 1,
            }),
          },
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
