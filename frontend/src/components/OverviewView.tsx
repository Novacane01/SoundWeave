import React, { useEffect, useRef, useState } from "react";
import {
  Calendar,
  Clock,
  Compass,
  Disc3,
  Flame,
  Headphones,
  Shuffle,
  Sparkles,
  TrendingUp,
} from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api } from "../api";
import { ArtworkImg } from "./ArtworkImg";
import { RefetchBar } from "./RefetchBar";
import {
  CHART_AXIS_TICK,
  CHART_BAR_CURSOR,
  CHART_GRID_STROKE,
  CHART_TOOLTIP_ITEM_STYLE,
  CHART_TOOLTIP_LABEL_STYLE,
  CHART_TOOLTIP_STYLE,
  colorForGenre,
} from "../colors";
import type {
  Dataset,
  GlobalFilters,
  OverviewData,
  RankingsResponse,
  ScopeMode,
  SpotifyConnectionStatus,
  SpotifyTimeRange,
} from "../types";
import type { SelectedEntity } from "./EntityDrawer";
import { LiveSpotifyOverview } from "./LiveSpotifyOverview";
import {
  EmptyLast12mCard,
  ScopeToggleBar,
  StaticFallbackBanner,
  useResolvedScope,
} from "./ScopeBar";
import { InfoTip, Tooltip as HoverTooltip } from "./Tooltip";
import { UniquenessCard } from "./UniquenessCard";

interface OverviewViewProps {
  filters: GlobalFilters | null;
  activeDataset?: Dataset;
  spotifyStatus: SpotifyConnectionStatus | null;
  scopeMode: ScopeMode;
  onChangeScopeMode: (mode: ScopeMode) => void;
  liveTimeRange: SpotifyTimeRange;
  onChangeLiveTimeRange: (tr: SpotifyTimeRange) => void;
  useDatasetLatest12m: boolean;
  onChangeUseDatasetLatest12m: (v: boolean) => void;
  isActive: boolean;
  cacheEpoch: number;
  onInspect: (entity: SelectedEntity) => void;
  onGoToEnrichment: () => void;
  onQuickFilterGenre: (genre: string) => void;
}

export const OverviewView: React.FC<OverviewViewProps> = ({
  filters,
  activeDataset,
  spotifyStatus,
  scopeMode,
  onChangeScopeMode,
  liveTimeRange,
  onChangeLiveTimeRange,
  useDatasetLatest12m,
  onChangeUseDatasetLatest12m,
  isActive,
  cacheEpoch,
  onInspect,
  onGoToEnrichment,
  onQuickFilterGenre,
}) => {
  const [overview, setOverview] = useState<OverviewData | null>(null);
  const [rankings, setRankings] = useState<RankingsResponse | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(true);
  const [loadingRankings, setLoadingRankings] = useState(true);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [rankingsError, setRankingsError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);

  const [volumeMetric, setVolumeMetric] = useState<"hours" | "plays" | "unique_artists">("hours");
  const [decadeMetric, setDecadeMetric] = useState<"hours" | "plays">("hours");
  const [entity, setEntity] = useState<"tracks" | "artists" | "albums">("artists");
  const [metric, setMetric] = useState<string>("plays");
  const [spanPenalty, setSpanPenalty] = useState<number>(0.55);
  const [minPlays, setMinPlays] = useState<number>(5);

  const lastOverviewKeyRef = useRef<string>("");
  const lastRankingsKeyRef = useRef<string>("");

  const resolved = useResolvedScope(
    filters,
    activeDataset,
    spotifyStatus,
    scopeMode,
    useDatasetLatest12m
  );
  const { showLiveSpotify, showEmptyLast12mFallback, effectiveStaticFilters } = resolved;

  useEffect(() => {
    if (!isActive || showLiveSpotify || showEmptyLast12mFallback || !effectiveStaticFilters) return;
    const reqKey = JSON.stringify({ effectiveStaticFilters, cacheEpoch, retryNonce });
    if (lastOverviewKeyRef.current === reqKey) return;

    let active = true;
    setLoadingOverview(true);
    setOverviewError(null);
    api
      .getOverview(effectiveStaticFilters)
      .then((res) => {
        if (active) {
          setOverview(res);
          lastOverviewKeyRef.current = reqKey;
        }
      })
      .catch((err: unknown) => {
        if (active) setOverviewError(err instanceof Error ? err.message : "Unable to load overview stats.");
      })
      .finally(() => {
        if (active) setLoadingOverview(false);
      });
    return () => {
      active = false;
    };
  }, [effectiveStaticFilters, isActive, showLiveSpotify, showEmptyLast12mFallback, cacheEpoch, retryNonce]);

  useEffect(() => {
    if (entity !== "albums" && (metric === "album_depth" || metric === "plays_per_track")) {
      setMetric("plays");
    }
  }, [entity, metric]);

  const [loadedEntity, setLoadedEntity] = useState<"artists" | "tracks" | "albums">(entity);
  const [debouncedMinPlays, setDebouncedMinPlays] = useState(minPlays);
  const [debouncedSpanPenalty, setDebouncedSpanPenalty] = useState(spanPenalty);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedMinPlays(minPlays);
      setDebouncedSpanPenalty(spanPenalty);
    }, 180);
    return () => window.clearTimeout(t);
  }, [minPlays, spanPenalty]);

  useEffect(() => {
    if (!isActive || showLiveSpotify || showEmptyLast12mFallback || !effectiveStaticFilters) return;
    const reqKey = JSON.stringify({
      effectiveStaticFilters,
      entity,
      metric,
      spanPenalty: debouncedSpanPenalty,
      minPlays: debouncedMinPlays,
      cacheEpoch,
      retryNonce,
    });
    if (lastRankingsKeyRef.current === reqKey) return;

    let active = true;
    setLoadingRankings(true);
    setRankingsError(null);
    api
      .getRankings(effectiveStaticFilters, {
        entity,
        metric,
        spanPenalty: debouncedSpanPenalty,
        minPlays: debouncedMinPlays,
        limit: 40,
      })
      .then((res) => {
        if (active) {
          setRankings(res);
          setLoadedEntity(entity);
          lastRankingsKeyRef.current = reqKey;
        }
      })
      .catch((err: unknown) => {
        if (active) setRankingsError(err instanceof Error ? err.message : "Unable to load rankings.");
      })
      .finally(() => {
        if (active) setLoadingRankings(false);
      });
    return () => {
      active = false;
    };
  }, [
    effectiveStaticFilters,
    entity,
    metric,
    debouncedSpanPenalty,
    debouncedMinPlays,
    isActive,
    showLiveSpotify,
    showEmptyLast12mFallback,
    cacheEpoch,
    retryNonce,
  ]);

  const modeSwitcherBar = (
    <ScopeToggleBar
      scopeMode={scopeMode}
      onChangeScopeMode={onChangeScopeMode}
      activeDataset={activeDataset}
      filters={filters}
      spotifyStatus={spotifyStatus}
      resolved={resolved}
      liveCaption="Live rankings, decades & uniqueness"
    />
  );

  if (showLiveSpotify) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        {modeSwitcherBar}
        <LiveSpotifyOverview
          datasetId={filters?.datasetId}
          timeRange={liveTimeRange}
          onChangeTimeRange={onChangeLiveTimeRange}
          cacheEpoch={cacheEpoch}
          onInspect={onInspect}
          onGoToEnrichment={onGoToEnrichment}
        />
      </div>
    );
  }

  if (showEmptyLast12mFallback) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        {modeSwitcherBar}
        <EmptyLast12mCard
          activeDataset={activeDataset}
          resolved={resolved}
          featureName="Top 50 Artists, Tracks, Genres, and Recently Played tracks"
          onGoToConnect={onGoToEnrichment}
          onUseDatasetLatest12m={() => onChangeUseDatasetLatest12m(true)}
        />
      </div>
    );
  }

  if (overviewError && !overview) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        {modeSwitcherBar}
        <div className="error-banner" role="alert">
          <span>Unable to load overview analytics. {overviewError}</span>
          <button type="button" className="btn btn-primary" onClick={() => setRetryNonce((n) => n + 1)}>
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (loadingOverview && !overview) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        {modeSwitcherBar}
        <div className="loading-state">Analyzing listening history…</div>
      </div>
    );
  }

  const k = overview?.kpis;
  const classifiedGenres = (overview?.broad_genres || []).filter((g) => g.genre !== "Unclassified").slice(0, 10);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      {modeSwitcherBar}

      {scopeMode === "last12m" && !resolved.isSpotifyConnected && (
        <StaticFallbackBanner
          resolved={resolved}
          useDatasetLatest12m={useDatasetLatest12m}
          onResetDatasetLatest12m={() => onChangeUseDatasetLatest12m(false)}
          onGoToConnect={onGoToEnrichment}
        />
      )}

      {k && k.genre_coverage_streams < 0.25 && (
        <div className="notice-banner">
          <div>
            <strong>Genres aren't enriched yet</strong> ({Math.round(k.genre_coverage_streams * 100)}% of streams tagged).
            Spotify's raw export omits genres — run free metadata enrichment in Datasets &amp; Spotify to unlock Genre Evolution and Genre Graphs.
          </div>
          <button type="button" className="btn btn-primary" onClick={onGoToEnrichment}>
            <Sparkles size={14} aria-hidden="true" /> Open Datasets &amp; Spotify
          </button>
        </div>
      )}

      <div className="refetch-surface" style={{ display: "flex", flexDirection: "column", gap: 18 }}>
        <RefetchBar active={loadingOverview && Boolean(overview)} label="Updating overview stats" />
        <div
          className={loadingOverview && Boolean(overview) ? "content-updating" : undefined}
          aria-busy={loadingOverview && Boolean(overview)}
          style={{ display: "flex", flexDirection: "column", gap: 18 }}
        >
      {k && (
        <div className="kpi-grid">
          <div className="kpi-card">
            <div className="kpi-label">
              Listening Time <Clock size={13} color="var(--accent)" />
            </div>
            <div className="kpi-value">{k.total_hours.toLocaleString()}h</div>
            <div className="kpi-meta">
              <span className="mono">{k.avg_daily_minutes}m</span> / active day ({k.active_days.toLocaleString()} days)
            </div>
          </div>

          <div className="kpi-card">
            <div className="kpi-label">
              Streams <Headphones size={13} color="var(--accent-cyan)" />
            </div>
            <div className="kpi-value">{k.total_streams.toLocaleString()}</div>
            <div className="kpi-meta">
              <span className="mono">{k.unique_tracks.toLocaleString()}</span> unique tracks
            </div>
          </div>

          <div className="kpi-card">
            <div className="kpi-label">
              Catalog Breadth <Disc3 size={13} color="#a855f7" />
            </div>
            <div className="kpi-value">{k.unique_artists.toLocaleString()}</div>
            <div className="kpi-meta">
              artists · <span className="mono">{k.unique_albums.toLocaleString()}</span> albums
            </div>
          </div>

          <div className="kpi-card">
            <div className="kpi-label">
              Longest Streak <Flame size={13} color="#f97316" />
            </div>
            <div className="kpi-value">{k.longest_streak_days}d</div>
            <div className="kpi-meta mono" style={{ fontSize: 11 }}>
              {k.longest_streak_start ? `${k.longest_streak_start} → ${k.longest_streak_end}` : "—"}
            </div>
          </div>

          <div className="kpi-card">
            <div className="kpi-label">
              <span style={{ display: "inline-flex", alignItems: "center" }}>
                Skip / Shuffle
                <InfoTip content="True skip rate is calculated across all play attempts (ignoring Min Play & Include Skipped) so skipped plays aren't hidden." />
              </span>
              <Shuffle size={13} color="#facc15" />
            </div>
            <div className="kpi-value">{Math.round(k.skip_rate * 100)}%</div>
            <div className="kpi-meta">
              skip rate · <span className="mono">{Math.round(k.shuffle_rate * 100)}%</span> shuffled
            </div>
          </div>

          <div className="kpi-card">
            <div className="kpi-label">
              <span style={{ display: "inline-flex", alignItems: "center" }}>
                Genre Coverage
                <InfoTip content="Percentage of qualifying streams whose artist has a mapped broad genre. Select the count below to open Datasets & Spotify." />
              </span>
              <Sparkles size={13} color="var(--accent)" aria-hidden="true" />
            </div>
            <button
              type="button"
              onClick={onGoToEnrichment}
              style={{
                width: "100%",
                textAlign: "start",
                border: "none",
                background: "transparent",
                padding: 0,
                color: "inherit",
                cursor: "pointer",
                display: "flex",
                flexDirection: "column",
                gap: 4,
              }}
            >
              <div className="kpi-value">{Math.round(k.genre_coverage_streams * 100)}%</div>
              <div className="kpi-meta">
                <span className="mono">{k.enriched_artists.toLocaleString()}</span> / {k.total_artists_in_slice.toLocaleString()} artists
              </div>
            </button>
          </div>

          <div className="kpi-card">
            <div className="kpi-label">
              <span style={{ display: "inline-flex", alignItems: "center" }}>
                Uniqueness
                <InfoTip content="75% artist obscurity (100 - listening-weighted global popularity) + 25% broad genre diversity entropy." />
              </span>
              <Compass size={13} color="var(--accent-cyan)" />
            </div>
            <div className="kpi-value">
              {k.uniqueness_score != null ? `${k.uniqueness_score}/100` : "—"}
            </div>
            <div className="kpi-meta">
              {k.uniqueness_score != null ? (
                <>
                  {k.uniqueness_label} · <span className="mono">{Math.round((k.popularity_coverage_ratio || 0) * 100)}%</span> hrs
                </>
              ) : (
                "Scoring on the fly via Deezer"
              )}
            </div>
          </div>
        </div>
      )}

      {/* Charts Row */}
      <div className="grid-2">
        <div className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">
                <TrendingUp size={15} color="var(--accent)" /> Listening Volume Over Time
              </h3>
              <p className="card-sub">Monthly activity across your selected date window</p>
            </div>
            <div className="seg-control">
              {(["hours", "plays", "unique_artists"] as const).map((m) => (
                <button
                  key={m}
                  className={`seg-btn ${volumeMetric === m ? "active" : ""}`}
                  onClick={() => setVolumeMetric(m)}
                >
                  {m === "hours" ? "Hours" : m === "plays" ? "Plays" : "Artists"}
                </button>
              ))}
            </div>
          </div>
          <div style={{ height: 250, width: "100%" }}>
            <ResponsiveContainer>
              <AreaChart data={overview?.monthly_volume || []}>
                <defs>
                  <linearGradient id="volFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#34c77b" stopOpacity={0.44} />
                    <stop offset="95%" stopColor="#34c77b" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke={CHART_GRID_STROKE} vertical={false} />
                <XAxis dataKey="year_month" tick={CHART_AXIS_TICK} minTickGap={30} />
                <YAxis tick={CHART_AXIS_TICK} width={40} />
                <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
                <Area
                  type="monotone"
                  dataKey={volumeMetric}
                  stroke="#34c77b"
                  strokeWidth={2}
                  fill="url(#volFill)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">Broad Genre Distribution</h3>
              <p className="card-sub">
                {classifiedGenres.length > 0
                  ? "Click a bar to filter the dashboard by genre"
                  : "Enrich artist metadata to populate broad genre distribution"}
              </p>
            </div>
            {overview?.decades && overview.decades.length > 0 && (
              <span className="pill">{overview.decades.length} decades tracked</span>
            )}
          </div>
          {classifiedGenres.length > 0 ? (
            <div style={{ height: 250, width: "100%" }}>
              <ResponsiveContainer>
                <BarChart data={classifiedGenres} layout="vertical" margin={{ left: 14, right: 16 }}>
                  <CartesianGrid stroke={CHART_GRID_STROKE} horizontal={false} />
                  <XAxis type="number" tick={CHART_AXIS_TICK} />
                  <YAxis
                    type="category"
                    dataKey="genre"
                    tick={{ fill: "#bab3a8", fontSize: 11.5 }}
                    width={136}
                  />
                  <Tooltip
                    cursor={CHART_BAR_CURSOR}
                    contentStyle={CHART_TOOLTIP_STYLE}
                    itemStyle={CHART_TOOLTIP_ITEM_STYLE}
                    labelStyle={CHART_TOOLTIP_LABEL_STYLE}
                    formatter={(value: number) => [`${value} hrs`, "Listening Time"]}
                  />
                  <Bar
                    dataKey="hours"
                    radius={[0, 5, 5, 0]}
                    cursor="pointer"
                    onClick={(data) => data?.genre && onQuickFilterGenre(data.genre)}
                  >
                    {classifiedGenres.map((entry, idx) => (
                      <Cell key={entry.genre} fill={colorForGenre(entry.genre, idx)} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="loading-state" style={{ flexDirection: "column", gap: 10 }}>
              <span style={{ color: "var(--text-muted)" }}>No genre tags cached yet for this slice.</span>
              <button className="btn btn-primary" onClick={onGoToEnrichment}>
                <Sparkles size={14} /> Run Free MusicBrainz / Spotify Enrichment
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Release Decade Spread (Static Export) */}
      <div className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">
              <Calendar size={15} color="var(--accent-cyan)" /> Release Decade Spread
            </h3>
            <p className="card-sub">
              {overview?.decades && overview.decades.length > 0
                ? "Listening distribution by track release era across your filtered history"
                : "Enrich track metadata (MusicBrainz + ListenBrainz) to unlock release decade stats"}
            </p>
          </div>
          {overview?.decades && overview.decades.length > 0 && (
            <div className="seg-control">
              <button
                className={`seg-btn ${decadeMetric === "hours" ? "active" : ""}`}
                onClick={() => setDecadeMetric("hours")}
              >
                Hours
              </button>
              <button
                className={`seg-btn ${decadeMetric === "plays" ? "active" : ""}`}
                onClick={() => setDecadeMetric("plays")}
              >
                Plays
              </button>
            </div>
          )}
        </div>
        {overview?.decades && overview.decades.length > 0 ? (
          <div style={{ height: 220, width: "100%" }}>
            <ResponsiveContainer>
              <BarChart data={overview.decades} margin={{ left: 0, right: 14, top: 8 }}>
                <CartesianGrid stroke={CHART_GRID_STROKE} vertical={false} />
                <XAxis dataKey="decade" tick={{ fill: "#bab3a8", fontSize: 11.5 }} />
                <YAxis tick={CHART_AXIS_TICK} width={42} />
                <Tooltip
                  cursor={CHART_BAR_CURSOR}
                  contentStyle={CHART_TOOLTIP_STYLE}
                  itemStyle={CHART_TOOLTIP_ITEM_STYLE}
                  labelStyle={CHART_TOOLTIP_LABEL_STYLE}
                  formatter={(value: number) => [
                    decadeMetric === "hours" ? `${value} hrs` : `${value.toLocaleString()} plays`,
                    decadeMetric === "hours" ? "Listening Time" : "Qualifying Plays",
                  ]}
                />
                <Bar dataKey={decadeMetric} fill="#5da9e9" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <div className="loading-state" style={{ minHeight: 110, flexDirection: "column", gap: 10 }}>
            <span style={{ color: "var(--text-muted)" }}>
              No track release years cached yet for this dataset slice.
            </span>
            <button className="btn btn-primary" onClick={onGoToEnrichment}>
              <Sparkles size={14} /> Run Track Enrichment
            </button>
          </div>
        )}
      </div>

      {/* Taste Uniqueness & Obscurity Breakdown */}
      <UniquenessCard
        profile={overview?.uniqueness}
        mode="static"
        popularitySource={overview?.kpis.popularity_source ?? "deezer"}
        onInspect={onInspect}
        onGoToEnrichment={onGoToEnrichment}
      />
        </div>
      </div>

      {/* Smart Rankings Table */}
      <div className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">Smart Rankings</h3>
            <p className="card-sub">
              Compare raw volume against span-weighted intensity (penalizing age-in-library) & album depth. Click any row to inspect.
            </p>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
            <div className="seg-control">
              {(["artists", "tracks", "albums"] as const).map((e) => (
                <button
                  key={e}
                  className={`seg-btn ${entity === e ? "active" : ""}`}
                  onClick={() => setEntity(e)}
                  style={{ textTransform: "capitalize" }}
                >
                  {e}
                </button>
              ))}
            </div>

            <div className="seg-control">
              <HoverTooltip content="Rank by total qualifying stream count.">
                <button className={`seg-btn ${metric === "plays" ? "active" : ""}`} onClick={() => setMetric("plays")}>
                  Plays
                </button>
              </HoverTooltip>
              <HoverTooltip content="Rank by total listening hours.">
                <button className={`seg-btn ${metric === "hours" ? "active" : ""}`} onClick={() => setMetric("hours")}>
                  Hours
                </button>
              </HoverTooltip>
              <HoverTooltip content="Plays / (library_span_months ^ span_penalty). Penalizes items spread thinly over many years to surface intense obsessions and recent favorites.">
                <button
                  className={`seg-btn ${metric === "intensity" ? "active" : ""}`}
                  onClick={() => setMetric("intensity")}
                >
                  Intensity
                </button>
              </HoverTooltip>
              {entity === "albums" && (
                <>
                  <HoverTooltip content="plays × log₂(1 + tracks) / tracks^0.35 — rewards listening across many unique tracks on an album rather than 1-track singles on repeat.">
                    <button
                      className={`seg-btn ${metric === "album_depth" ? "active" : ""}`}
                      onClick={() => setMetric("album_depth")}
                    >
                      Album Depth
                    </button>
                  </HoverTooltip>
                  <HoverTooltip content="Total album plays divided by unique tracks heard — measures average replay density per track.">
                    <button
                      className={`seg-btn ${metric === "plays_per_track" ? "active" : ""}`}
                      onClick={() => setMetric("plays_per_track")}
                    >
                      Plays/Track
                    </button>
                  </HoverTooltip>
                </>
              )}
            </div>
          </div>
        </div>

        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 18,
            alignItems: "center",
            padding: "9px 12px",
            borderRadius: 10,
            background: "rgba(255,255,255,0.025)",
            marginBottom: 14,
            fontSize: 12,
            color: "var(--text-secondary)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ display: "inline-flex", alignItems: "center" }}>
              Min plays:
              <InfoTip content="Minimum qualifying play count required to appear in rankings. Raise this to filter out low-sample outliers in Intensity or Plays/Track." />
            </span>
            <input
              type="range"
              min={1}
              max={50}
              value={minPlays}
              onChange={(e) => setMinPlays(Number(e.target.value))}
              style={{ width: 90 }}
            />
            <span className="mono" style={{ color: "var(--text-primary)" }}>{minPlays}</span>
          </div>

          {metric === "intensity" && (
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ display: "inline-flex", alignItems: "center" }}>
                Age-in-library penalty:
                <InfoTip content="Exponent on active library span in months: plays / span_months^penalty. 0.00 = raw plays; 0.55 = balanced; 1.00 = plays per month." />
              </span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={spanPenalty}
                onChange={(e) => setSpanPenalty(Number(e.target.value))}
                style={{ width: 110 }}
              />
              <span className="mono" style={{ color: "var(--accent-emerald)" }}>{spanPenalty.toFixed(2)}</span>
              <span style={{ color: "var(--text-muted)", fontSize: 11 }}>
                (higher = favors intense bursts & recent favorites over older catalog)
              </span>
            </div>
          )}

          {rankings && (
            <span className="mono" style={{ marginLeft: "auto", color: "var(--text-muted)" }}>
              {rankings.total_candidates.toLocaleString()} qualifying {loadedEntity}
            </span>
          )}
        </div>

        {rankingsError && !rankings ? (
          <div className="error-banner" role="alert">
            <span>Unable to load rankings. {rankingsError}</span>
            <button type="button" className="btn" onClick={() => setRetryNonce((n) => n + 1)}>
              Retry
            </button>
          </div>
        ) : loadingRankings && !rankings ? (
          <div className="loading-state">Computing rankings…</div>
        ) : (
          <div className="table-scroll refetch-surface">
            <RefetchBar active={loadingRankings && Boolean(rankings)} label="Updating rankings" />
            <table
              className={`data-table${loadingRankings && Boolean(rankings) ? " content-updating" : ""}`}
              aria-busy={loadingRankings && Boolean(rankings)}
            >
              <thead>
                <tr>
                  <th style={{ width: 38 }}>#</th>
                  <th>{loadedEntity === "artists" ? "Artist" : loadedEntity === "albums" ? "Album" : "Track"}</th>
                  <th>Genre</th>
                  <th style={{ textAlign: "end" }}>Score</th>
                  <th style={{ textAlign: "end" }}>Plays</th>
                  <th style={{ textAlign: "end" }}>Hours</th>
                  {loadedEntity !== "tracks" && <th style={{ textAlign: "end" }}>Tracks</th>}
                  <th style={{ textAlign: "end" }}>Span</th>
                  <th style={{ textAlign: "end" }}>Skip %</th>
                </tr>
              </thead>
              <tbody>
                {(rankings?.items || []).length === 0 ? (
                  <tr>
                    <td colSpan={loadedEntity === "tracks" ? 8 : 9} style={{ textAlign: "center", padding: "24px 12px", color: "var(--ink-muted)" }}>
                      No qualifying {loadedEntity} match the current filters. Lower Min plays or adjust the global date/genre filter.
                    </td>
                  </tr>
                ) : (rankings?.items || []).map((item, idx) => {
                  const inspectEntity = () =>
                    onInspect({
                      type: loadedEntity === "artists" ? "artist" : loadedEntity === "albums" ? "album" : "track",
                      key: item.key,
                    });
                  return (
                  <tr
                    key={item.key}
                    className="clickable"
                    onClick={inspectEntity}
                  >
                    <td className="mono" style={{ color: "var(--ink-muted)" }}>
                      {idx + 1}
                    </td>
                    <td>
                      <button
                        type="button"
                        className="row-action-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          inspectEntity();
                        }}
                      >
                        <ArtworkImg src={item.image_url} fallbackLabel={item.name} />
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontWeight: 500, color: "var(--ink-primary)" }}>{item.name}</div>
                          {item.subtitle && (
                            <div style={{ fontSize: "0.74rem", color: "var(--ink-muted)" }}>{item.subtitle}</div>
                          )}
                        </div>
                      </button>
                    </td>
                    <td>
                      <span
                        className="pill"
                        style={{
                          borderColor:
                            item.primary_genre !== "Unclassified"
                              ? `${colorForGenre(item.primary_genre)}55`
                              : undefined,
                          color:
                            item.primary_genre !== "Unclassified"
                              ? colorForGenre(item.primary_genre)
                              : "var(--text-muted)",
                        }}
                      >
                        {item.primary_genre}
                      </span>
                    </td>
                    <td className="mono" style={{ textAlign: "right", fontWeight: 600, color: "var(--accent-emerald)" }}>
                      {item.score.toLocaleString()}
                    </td>
                    <td className="mono" style={{ textAlign: "right" }}>
                      {item.plays.toLocaleString()}
                    </td>
                    <td className="mono" style={{ textAlign: "right", color: "var(--text-secondary)" }}>
                      {item.hours}h
                    </td>
                    {loadedEntity !== "tracks" && (
                      <td className="mono" style={{ textAlign: "right", color: "var(--text-secondary)" }}>
                        {item.unique_tracks}
                      </td>
                    )}
                    <td className="mono" style={{ textAlign: "right", color: "var(--text-muted)", fontSize: 11.5 }}>
                      {item.first_played?.slice(0, 4)}–{item.last_played?.slice(0, 4)}
                    </td>
                    <td className="mono" style={{ textAlign: "end", color: "var(--ink-secondary)" }}>
                      {Math.round(item.skip_rate * 100)}%
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
