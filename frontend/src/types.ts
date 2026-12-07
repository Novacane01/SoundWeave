export interface Dataset {
  id: number;
  name: string;
  source_type: string;
  created_at: string;
  total_rows: number;
  music_rows: number;
  min_ts: string | null;
  max_ts: string | null;
}

export interface GlobalFilters {
  datasetId: number;
  startDate: string;
  endDate: string;
  minSeconds: number;
  includeSkipped: boolean;
  shuffleMode: "all" | "shuffle_only" | "intentional_only";
  mediaTypes: string[];
  broadGenre: string;
}

export interface UniquenessArtistSample {
  artist_key: string | null;
  name: string;
  popularity: number;
  obscurity: number;
  primary_genre: string;
  image_url: string | null;
  plays: number | null;
  rank: number | null;
}

export interface UniquenessProfile {
  uniqueness_score: number | null;
  uniqueness_label: string;
  obscurity_score: number | null;
  genre_diversity_score: number | null;
  avg_popularity: number | null;
  scored_artists: number;
  total_artists: number;
  coverage_ratio: number;
  buckets: {
    bucket: string;
    artists: number;
    share: number;
  }[];
  hidden_gems: UniquenessArtistSample[];
  mainstream_staples: UniquenessArtistSample[];
}

export interface OverviewData {
  kpis: {
    total_streams: number;
    total_hours: number;
    unique_tracks: number;
    unique_artists: number;
    unique_albums: number;
    skip_rate: number;
    shuffle_rate: number;
    avg_daily_minutes: number;
    active_days: number;
    longest_streak_days: number;
    longest_streak_start: string | null;
    longest_streak_end: string | null;
    min_ts: string | null;
    max_ts: string | null;
    genre_coverage_streams: number;
    genre_coverage_artists: number;
    enriched_artists: number;
    total_artists_in_slice: number;
    uniqueness_score?: number | null;
    uniqueness_label?: string;
    obscurity_score?: number | null;
    genre_diversity_score?: number | null;
    avg_popularity?: number | null;
    popularity_coverage_ratio?: number;
    popularity_source?: string | null;
  };
  uniqueness?: UniquenessProfile;
  monthly_volume: {
    year_month: string;
    plays: number;
    hours: number;
    unique_artists: number;
    unique_tracks: number;
  }[];
  broad_genres: {
    genre: string;
    plays: number;
    hours: number;
    artists: number;
  }[];
  decades: {
    decade: string;
    plays: number;
    hours: number;
  }[];
}

export interface RankingItem {
  key: string;
  name: string;
  subtitle: string;
  album_name: string | null;
  artist_key: string | null;
  plays: number;
  hours: number;
  score: number;
  intensity_score: number;
  album_depth_score: number;
  plays_per_track: number;
  unique_tracks: number;
  span_days: number;
  first_played: string | null;
  last_played: string | null;
  skip_rate: number;
  shuffle_rate: number;
  primary_genre: string;
  raw_genres: string[];
  image_url: string | null;
  release_year: number | null;
}

export interface RankingsResponse {
  entity: "tracks" | "artists" | "albums";
  metric: string;
  span_penalty: number;
  total_candidates: number;
  items: RankingItem[];
}

export interface GenreTimelineResponse {
  granularity: "month" | "quarter" | "year";
  level: "broad" | "subgenre";
  parent_genre: string | null;
  value_mode: "hours" | "plays" | "share";
  series: string[];
  timeline: Record<string, string | number>[];
  summary: { genre: string; value: number; share: number }[];
  coverage: {
    classified_streams: number;
    total_streams: number;
    ratio: number;
  };
}

export interface GraphNode {
  id: string;
  label: string;
  sublabel: string;
  plays: number;
  hours: number;
  primary_genre: string;
  genres: string[];
  community: number;
  degree: number;
  first_year: number;
  last_year: number;
  peak_month: string | null;
  image_url: string | null;
  image_urls?: string[];
}

export type GraphEdgeMode = "genre" | "transition" | "era" | "session";
export type GraphIntentMode = "deliberate" | "non_shuffle";

export interface GraphEdge {
  source: string;
  target: string;
  weight: number;
  raw_count: number;
  context: string;
  share_pct?: number;
  lift?: number;
}

export interface GraphResponse {
  node_type: "artist" | "track" | "genre";
  edge_mode: GraphEdgeMode;
  directed?: boolean;
  intent_mode?: GraphIntentMode | null;
  nodes: GraphNode[];
  edges: GraphEdge[];
  communities: {
    id: number;
    name: string;
    subtitle?: string | null;
    size: number;
    top_node: string;
    top_nodes?: string[];
  }[];
  available_years: number[];
  stats: {
    node_count: number;
    edge_count: number;
    community_count: number;
    needs_genre_enrichment: boolean;
    shuffle_filter_overridden?: boolean;
    total_transitions?: number;
  };
}

export interface SearchEntityResult {
  type: "artist" | "track" | "album" | "genre";
  key: string;
  name: string;
  subtitle: string;
  plays: number;
  hours: number;
  image_url: string | null;
}

export interface EntitySearchApiResponse {
  query: string;
  artists: SearchEntityResult[];
  tracks: SearchEntityResult[];
  albums: SearchEntityResult[];
  genres: SearchEntityResult[];
}

export interface HabitsResponse {
  heatmap: { day: number; hour: number; plays: number; hours: number }[];
  binge_days: { day: string; plays: number; hours: number; unique_artists: number }[];
  sessions: {
    total_sessions: number;
    avg_minutes: number;
    longest_minutes: number;
    histogram: { bucket: string; sessions: number }[];
  };
  skip_analysis: {
    most_skipped: {
      key: string;
      track_name: string;
      artist_name: string;
      attempts: number;
      skips: number;
      skip_rate: number;
    }[];
    zero_skip_gems: {
      key: string;
      track_name: string;
      artist_name: string;
      attempts: number;
      skips: number;
      skip_rate: number;
    }[];
    reason_start: { reason: string; plays: number }[];
    reason_end: { reason: string; plays: number }[];
  };
  shuffle_by_year: {
    year: number;
    shuffle_plays: number;
    intentional_plays: number;
    shuffle_pct: number;
  }[];
  discovery: {
    year: number;
    total_artists: number;
    new_artists: number;
    returning_artists: number;
    discovery_rate: number;
  }[];
  forgotten_favorites: {
    key: string;
    track_name: string;
    artist_name: string;
    plays: number;
    hours: number;
    first_played: string;
    last_played: string;
  }[];
  platforms: { platform: string; plays: number; hours: number }[];
  countries: {
    country: string;
    plays: number;
    hours: number;
    first_seen: string;
    last_seen: string;
  }[];
}

import type { TimelineGranularity } from "./components/timelineSliceState";

export type EntityTimelineGranularity = TimelineGranularity;

export interface EntityTimelineBucket {
  bucket_key: string;
  year_month: string;
  label: string;
  short_label: string;
  start_date: string;
  end_date: string;
  plays: number;
  hours: number;
}

export interface EntityTimelineSlice {
  entity_type: "artist" | "track" | "album" | "genre";
  key: string;
  slice_start: string;
  slice_end: string;
  granularity: EntityTimelineGranularity;
  plays: number;
  hours: number;
  skip_rate: number;
  shuffle_rate: number;
  peak_key: string | null;
  peak_label: string | null;
  peak_plays: number;
  children_type: "artist" | "track";
  top_children: { key: string; name: string; plays: number; hours: number }[];
  timeline: EntityTimelineBucket[];
}

export interface EntityDetail {
  entity_type: "artist" | "track" | "album" | "genre";
  key: string;
  title: string;
  subtitle: string;
  image_url: string | null;
  release_year: number | null;
  popularity?: number | null;
  primary_genre: string;
  broad_genres: string[];
  raw_genres: string[];
  plays: number;
  hours: number;
  first_played: string | null;
  last_played: string | null;
  peak_month: string | null;
  peak_label?: string | null;
  peak_month_plays: number;
  skip_rate: number;
  shuffle_rate: number;
  timeline_granularity: EntityTimelineGranularity;
  timeline: EntityTimelineBucket[];
  children_type: "artist" | "track";
  top_children: { key: string; name: string; plays: number; hours: number }[];
  neighbors: { key: string; name: string; subtitle: string; weight: number }[];
}

export interface EntityExternalInfo {
  entity_type: "artist" | "track" | "album" | "genre";
  entity_key: string;
  title: string;
  summary: string | null;
  short_description: string | null;
  origin: string | null;
  active_years: string | null;
  artist_type: string | null;
  similar_artists: string[];
  listeners: number | null;
  sources: string[];
  links: {
    wikipedia: string | null;
    spotify: string | null;
    musicbrainz: string | null;
    lastfm: string | null;
  };
  cached: boolean;
  offline_fallback: boolean;
  fetched_at: string;
}

export interface GraphAudioPreview {
  entity_type: "artist" | "track" | "genre";
  entity_key: string;
  preview_url: string | null;
  track_title: string | null;
  artist_name: string | null;
  album_name?: string | null;
  album_image_url: string | null;
  duration_sec?: number | null;
  explicit?: boolean;
  spotify_url?: string | null;
  deezer_url?: string | null;
  source: string | null;
  cached: boolean;
}

export interface CacheStatus {
  data_version: number;
  memory_entries: number;
  disk_entries: number;
  disk_bytes: number;
}

export interface EnrichmentStatus {
  running: boolean;
  status: string;
  stage: string;
  processed: number;
  total: number;
  enriched_artists: number;
  enriched_tracks: number;
  message: string;
  started_at: string | null;
  finished_at: string | null;
  dataset_id: number | null;
  data_version?: number;
  lastfm_fallback_available?: boolean;
  cache: {
    total_artists: number;
    tagged_artists: number;
    artists_with_art: number;
    scored_artists?: number;
    enriched_tracks: number;
    open_catalog_artists?: number;
    runtime_cached_artists?: number;
    untagged_attempted?: number;
  };
}

export interface HostedUser {
  username: string;
  display_name: string;
  is_admin: boolean;
}

export interface AuthStatusResponse {
  hosted_mode: boolean;
  authenticated: boolean;
  user: HostedUser | null;
}

export interface PublicSettings {
  spotify_client_id: { configured: boolean; preview: string; managed_by_server?: boolean };
  spotify_client_secret: { configured: boolean; preview: string; managed_by_server?: boolean };
  lastfm_api_key: { configured: boolean; preview: string; managed_by_server?: boolean };
}

export interface SpotifyAccountProfile {
  spotify_user_id: string;
  display_name: string;
  avatar_url: string | null;
  country: string | null;
  product: string | null;
  profile_url: string | null;
  scopes: string[];
  connected_at: string | null;
  updated_at: string | null;
  expires_at: number;
  expires_in_seconds: number;
  has_refresh_token: boolean;
  token_valid: boolean;
}

export interface SpotifyConnectionStatus {
  client_id_configured: boolean;
  managed_by_server?: boolean;
  redirect_uri: string;
  required_scopes: { scope: string; description: string }[];
  connected: boolean;
  account: SpotifyAccountProfile | null;
  verify_error: string | null;
}

export interface SpotifyAuthStartResponse {
  authorize_url: string;
  state: string;
  redirect_uri: string;
  scopes: string[];
}

export type SpotifyTimeRange = "short_term" | "medium_term" | "long_term";

export interface SpotifyLiveArtist {
  rank: number;
  id: string;
  name: string;
  subtitle: string;
  image_url: string | null;
  primary_genre: string;
  broad_genres: string[];
  raw_genres: string[];
  popularity: number | null;
  followers: number | null;
  spotify_url: string | null;
  entity_key: string | null;
  in_static_dataset: boolean;
  static_plays: number;
  trend: "up" | "down" | "steady" | "new" | "cooling";
  rank_delta: number | null;
  compare_rank: number | null;
  compare_label: string;
}

export interface SpotifyLiveTrack {
  rank: number;
  id: string;
  name: string;
  subtitle: string;
  album_name: string;
  image_url: string | null;
  primary_genre: string;
  raw_genres: string[];
  popularity: number | null;
  duration_ms: number | null;
  release_year: number | null;
  spotify_url: string | null;
  entity_key: string | null;
  in_static_dataset: boolean;
  static_plays: number;
  trend: "up" | "down" | "steady" | "new" | "cooling";
  rank_delta: number | null;
  compare_rank: number | null;
  compare_label: string;
}

export interface SpotifyLiveAlbum {
  rank: number;
  id: string;
  name: string;
  subtitle: string;
  image_url: string | null;
  primary_genre: string;
  release_year: number | null;
  track_count: number;
  best_track_rank: number;
  score: number;
  popularity: number | null;
  spotify_url: string | null;
  entity_key: string | null;
  in_static_dataset: boolean;
  static_plays: number;
}

export interface SpotifyRecentPlay {
  played_at: string;
  played_at_epoch: number;
  track_id: string;
  track_name: string;
  artist_name: string;
  album_name: string | null;
  album_image_url: string | null;
  duration_ms: number | null;
  popularity: number | null;
  track_url: string | null;
  artist_key: string | null;
}

export interface SpotifyLiveOverview {
  connected: boolean;
  time_range: SpotifyTimeRange;
  time_range_label: string;
  fetched_at?: string;
  from_cache?: boolean;
  warnings?: string[];
  account?: {
    spotify_user_id: string;
    display_name: string;
    avatar_url: string | null;
  };
  kpis?: {
    top_artists_count: number;
    top_tracks_count: number;
    top_albums_count: number;
    top_genre: string | null;
    top_genre_share: number;
    tagged_artists_count: number;
    avg_popularity: number | null;
    uniqueness_score: number | null;
    uniqueness_label: string;
    obscurity_score?: number | null;
    genre_diversity_score?: number | null;
    popularity_source?: string | null;
    new_discoveries_count: number;
    median_release_year: number | null;
    avg_release_year: number | null;
    decades_count: number;
    recent_plays_archived: number;
  };
  uniqueness?: UniquenessProfile;
  broad_genres?: {
    genre: string;
    score: number;
    share: number;
    artists: number;
  }[];
  decades?: { decade: string; tracks: number }[];
  popularity_buckets?: { bucket: string; tracks: number; artists: number }[];
  top_artists?: SpotifyLiveArtist[];
  top_tracks?: SpotifyLiveTrack[];
  top_albums?: SpotifyLiveAlbum[];
  recently_played?: SpotifyRecentPlay[];
}

export type ScopeMode = "export" | "last12m";

export interface SpotifyLiveGenreSummaryItem {
  genre: string;
  value: number;
  share: number;
  share_12m: number;
  share_6m: number;
  share_4w: number;
  delta_4w_vs_12m: number;
  artists: number;
}

export interface SpotifyLiveGenreTimelineResponse {
  connected: boolean;
  fetched_at?: string;
  from_cache?: boolean;
  account?: {
    spotify_user_id: string;
    display_name: string;
  };
  level?: "broad" | "subgenre";
  parent_genre?: string | null;
  value_mode?: "share" | "score";
  series?: string[];
  timeline?: Record<string, string | number>[];
  summary?: SpotifyLiveGenreSummaryItem[];
  genre_of_the_moment?: SpotifyLiveGenreSummaryItem | null;
  coverage?: {
    classified_slots: number;
    total_slots: number;
    ratio: number;
  };
  warnings?: string[];
}

export interface SpotifyLiveGraphResponse extends GraphResponse {
  connected: boolean;
  fetched_at?: string;
  from_cache?: boolean;
  recent_plays_count?: number;
  warnings?: string[];
}

export interface SpotifyLiveHabitsResponse {
  connected: boolean;
  fetched_at?: string;
  from_cache?: boolean;
  account?: {
    spotify_user_id: string;
    display_name: string;
  };
  recent_plays_archived?: number;
  heatmap?: { day: number; hour: number; plays: number; hours: number }[];
  sessions?: {
    total_sessions: number;
    avg_minutes: number;
    longest_minutes: number;
    histogram: { bucket: string; sessions: number }[];
  };
  binge_days?: { day: string; plays: number; hours: number; unique_artists: number }[];
  window_turnover?: {
    window: string;
    total: number;
    new_since_export: number;
    returning_from_export: number;
    new_vs_12m: number;
    core_12m: number;
  }[];
  rising_obsessions?: {
    name: string;
    rank_4w: number;
    rank_12m: number | null;
    delta: number | null;
    status: string;
    primary_genre: string;
    image_url: string | null;
    entity_key: string | null;
    in_static_dataset: boolean;
  }[];
  cooling_staples?: {
    name: string;
    rank_12m: number;
    primary_genre: string;
    image_url: string | null;
    entity_key: string | null;
    in_static_dataset: boolean;
    static_plays: number;
  }[];
  track_length?: {
    avg_seconds: number | null;
    median_seconds: number | null;
    explicit_pct: number;
    distribution: { bucket: string; tracks: number }[];
  };
  saved_library?: {
    total_fetched: number;
    by_month: { month: string; saved: number }[];
    recent_tracks: {
      added_at: string;
      track_name: string;
      artist_name: string;
      album_name: string;
      image_url: string | null;
      spotify_url: string | null;
    }[];
  };
  warnings?: string[];
}

export interface TaxonomyResponse {
  broad_genres: string[];
  overrides: {
    tag_to_broad: Record<string, string>;
    artist_overrides: Record<string, string[]>;
    ignored_tags: string[];
  };
  artists: {
    artist_key: string;
    artist_name: string;
    primary_broad_genre: string;
    broad_genres: string[];
    raw_genres: string[];
    source: string | null;
    plays: number;
  }[];
}

export type ListeningSourceMode = "auto" | "live" | "export";

export interface HomePlayItem {
  played_at: string;
  track_name: string;
  artist_name: string;
  album_name: string | null;
  image_url: string | null;
  duration_ms: number | null;
  primary_genre: string;
  spotify_url: string;
  track_key: string | null;
  artist_key: string | null;
  album_key: string | null;
  in_static_dataset: boolean;
  is_playing?: boolean;
  progress_ms?: number | null;
}

export interface HomeAlbumItem {
  album_key: string;
  album_name: string;
  artist_name: string;
  artist_key: string | null;
  image_url: string | null;
  last_played_at: string;
  recent_play_count: number;
  recent_tracks: string[];
  primary_genre: string;
  spotify_url: string;
  in_static_dataset: boolean;
}

export interface HomeArtistItem {
  artist_key: string;
  artist_name: string;
  image_url: string | null;
  last_played_at: string;
  last_track_name: string;
  recent_play_count: number;
  primary_genre: string;
  spotify_url: string;
  in_static_dataset: boolean;
}

export interface HomeCurrentVibe {
  summary: string;
  top_genres: {
    genre: string;
    share: number;
    artists: string[];
  }[];
  subgenres: string[];
}

export interface HomeRecentResponse {
  effective_source: "live" | "export";
  connected: boolean;
  account?: {
    spotify_user_id: string;
    display_name: string;
    avatar_url: string | null;
  };
  dataset_name?: string;
  fetched_at?: string;
  from_cache?: boolean;
  date_range_label: string;
  last_played: HomePlayItem | null;
  last_album: HomeAlbumItem | null;
  recent_albums: HomeAlbumItem[];
  recent_artists: HomeArtistItem[];
  recent_plays: HomePlayItem[];
  current_vibe: HomeCurrentVibe;
  warnings: string[];
}

export type RecommendationEntityType = "track" | "artist" | "album";
export type RecommendationEntityFilter = "all" | RecommendationEntityType;

export interface RecommendationItem {
  item_key: string;
  entity_type: RecommendationEntityType;
  title: string;
  subtitle: string;
  album_name: string | null;
  image_url: string | null;
  preview_url: string | null;
  preview_track_name?: string | null;
  spotify_url: string;
  genre: string;
  reason: string;
  shelf: "vibe" | "wildcard" | "throwback";
  novelty: "new" | "deep_cut" | "vault";
  novelty_label: string;
  popularity?: number | null;
  release_year?: number | null;
  duration_ms?: number | null;
  is_saved: boolean;
  in_static_dataset?: boolean;
  entity_key?: string | null;
  created_at?: string;
}

export interface RecommendationShelf {
  id: "vibe" | "wildcard" | "throwback";
  title: string;
  subtitle: string;
  seed_artists?: string[];
  active_genre?: string;
  peak_year?: number | null;
  past_plays?: number;
  items: RecommendationItem[];
}

export interface RecommendationsResponse {
  effective_source: "live" | "export";
  connected: boolean;
  engine: string;
  fetched_at: string;
  from_cache: boolean;
  seed_offset: number;
  allow_known_deep_cuts: boolean;
  saved_count: number;
  dismissed_count: number;
  current_top_genres: { genre: string; share: number }[];
  available_wildcard_genres: string[];
  available_throwback_genres: string[];
  shelves: {
    vibe: RecommendationShelf;
    wildcard: RecommendationShelf;
    throwback: RecommendationShelf;
  };
  warnings: string[];
}

export type TimeMachineEntity = "track" | "artist" | "genre";
export type TimeMachineGranularity = "month" | "quarter" | "year";
export type TimeMachineMetric = "hours" | "plays";

export interface TimeMachineTrackBase {
  entity_type: TimeMachineEntity;
  key: string;
  name: string;
  subtitle: string;
  secondary_label: string;
  track_key: string;
  track_id: string | null;
  track_name: string;
  artist_name: string;
  artist_key: string | null;
  album_name: string;
  hours: number;
  plays: number;
  album_image_url: string | null;
  artist_image_url: string | null;
  image_url: string | null;
}

export interface TimeMachineTopTrack extends TimeMachineTrackBase {
  share_pct: number;
  primary_genre: string;
}

export interface TimeMachineRunnerUp extends TimeMachineTrackBase {
  rank: number;
}

export interface TimeMachinePeriod {
  period: string;
  label: string;
  short_label: string;
  year: number;
  period_total_hours: number;
  period_total_plays: number;
  top_genre: string | null;
  streak_count: number;
  top_item: TimeMachineTopTrack;
  top_track: TimeMachineTopTrack;
  runners_up: TimeMachineRunnerUp[];
}

export interface TimeMachineResponse {
  entity: TimeMachineEntity;
  granularity: TimeMachineGranularity;
  metric: TimeMachineMetric;
  total_periods: number;
  periods: TimeMachinePeriod[];
}
