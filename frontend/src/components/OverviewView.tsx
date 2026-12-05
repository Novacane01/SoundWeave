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
import { colorForGenre } from "../colors";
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
  filters: GlobalFilters;
  activeDataset: Dataset;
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
    if (!isActive || showLiveSpotify || showEmptyLast12mFallback) return;
    const reqKey = JSON.stringify({ effectiveStaticFilters, cacheEpoch });
    if (lastOverviewKeyRef.current === reqKey) return;

    let active = true;
    setLoadingOverview(true);
    api
      .getOverview(effectiveStaticFilters)
      .then((res) => {
        if (active) {
          setOverview(res);
          lastOverviewKeyRef.current = reqKey;
        }
      })
      .finally(() => {
        if (active) setLoadingOverview(false);
      });
    return () => {
      active = false;
    };
  }, [effectiveStaticFilters, isActive, showLiveSpotify, showEmptyLast12mFallback, cacheEpoch]);

  useEffect(() => {
    if (entity !== "albums" && (metric === "album_depth" || metric === "plays_per_track")) {
      setMetric("plays");
    }
  }, [entity, metric]);

  useEffect(() => {
    if (!isActive || showLiveSpotify || showEmptyLast12mFallback) return;
    const reqKey = JSON.stringify({
      effectiveStaticFilters,
      entity,
      metric,
      spanPenalty,
      minPlays,
      cacheEpoch,
    });
    if (lastRankingsKeyRef.current === reqKey) return;

    let active = true;
    setLoadingRankings(true);
    api
      .getRankings(effectiveStaticFilters, {
        entity,
        metric,
        spanPenalty,
        minPlays,
        limit: 40,
      })
      .then((res) => {
        if (active) {
          setRankings(res);
          lastRankingsKeyRef.current = reqKey;
        }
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
    spanPenalty,
    minPlays,
    isActive,
    showLiveSpotify,
    showEmptyLast12mFallback,
    cacheEpoch,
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
          datasetId={filters.datasetId}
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

  if (loadingOverview && !overview) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        {modeSwitcherBar}
        <div className="loading-state">Analyzing streaming telemetry...</div>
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
            Spotify's raw export omits genres — run free MusicBrainz lookup or add Spotify/Last.fm keys in the Enrichment Manager to unlock Genre Evolution and Genre Graphs.
          </div>
          <button className="btn btn-primary" onClick={onGoToEnrichment}>
            <Sparkles size={14} /> Open Enrichment
          </button>
        </div>
      )}

      {k && (
        <div className="kpi-grid">
          <div className="kpi-card">
            <div className="kpi-label">
              Listening Time <Clock size={13} color="#1ed760" />
            </div>
            <div className="kpi-value">{k.total_hours.toLocaleString()}h</div>
            <div className="kpi-meta">
              <span className="mono">{k.avg_daily_minutes}m</span> / active day ({k.active_days.toLocaleString()} days)
            </div>
          </div>

          <div className="kpi-card">
            <div className="kpi-label">
              Streams <Headphones size={13} color="#38bdf8" />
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

          <div className="kpi-card" style={{ cursor: "pointer" }} onClick={onGoToEnrichment}>
            <div className="kpi-label">
              <span style={{ display: "inline-flex", alignItems: "center" }}>
                Genre Coverage
                <InfoTip content="Percentage of qualifying streams whose artist has a mapped broad genre. Click to open Metadata Enrichment." />
              </span>
              <Sparkles size={13} color="#1ed760" />
            </div>
            <div className="kpi-value">{Math.round(k.genre_coverage_streams * 100)}%</div>
            <div className="kpi-meta">
              <span className="mono">{k.enriched_artists.toLocaleString()}</span> / {k.total_artists_in_slice.toLocaleString()} artists
            </div>
          </div>

          <div
            className="kpi-card"
            style={{ cursor: k.uniqueness_score == null ? "pointer" : "default" }}
            onClick={() => {
              if (k.uniqueness_score == null) onGoToEnrichment();
            }}
          >
            <div className="kpi-label">
              <span style={{ display: "inline-flex", alignItems: "center" }}>
                Uniqueness
                <InfoTip content="75% artist obscurity (100 - listening-weighted global popularity) + 25% broad genre diversity entropy." />
              </span>
              <Compass size={13} color="#38bdf8" />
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
                <TrendingUp size={15} color="#1ed760" /> Listening Volume Over Time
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
                    <stop offset="5%" stopColor="#1ed760" stopOpacity={0.5} />
                    <stop offset="95%" stopColor="#1ed760" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} />
                <XAxis dataKey="year_month" tick={{ fill: "#64748b", fontSize: 11 }} minTickGap={30} />
                <YAxis tick={{ fill: "#64748b", fontSize: 11 }} width={40} />
                <Tooltip
                  contentStyle={{
                    background: "#0f1520",
                    border: "1px solid rgba(255,255,255,0.14)",
                    borderRadius: 10,
                    fontSize: 12,
                  }}
                />
                <Area
                  type="monotone"
                  dataKey={volumeMetric}
                  stroke="#1ed760"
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
                  <CartesianGrid stroke="rgba(255,255,255,0.05)" horizontal={false} />
                  <XAxis type="number" tick={{ fill: "#64748b", fontSize: 11 }} />
                  <YAxis
                    type="category"
                    dataKey="genre"
                    tick={{ fill: "#cbd5e1", fontSize: 11.5 }}
                    width={136}
                  />
                  <Tooltip
                    contentStyle={{
                      background: "#0f1520",
                      border: "1px solid rgba(255,255,255,0.14)",
                      borderRadius: 10,
                      fontSize: 12,
                    }}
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
              <Calendar size={15} color="#38bdf8" /> Release Decade Spread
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
                <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} />
                <XAxis dataKey="decade" tick={{ fill: "#cbd5e1", fontSize: 11.5 }} />
                <YAxis tick={{ fill: "#64748b", fontSize: 11 }} width={42} />
                <Tooltip
                  contentStyle={{
                    background: "#0f1520",
                    border: "1px solid rgba(255,255,255,0.14)",
                    borderRadius: 10,
                    fontSize: 12,
                  }}
                  formatter={(value: number) => [
                    decadeMetric === "hours" ? `${value} hrs` : `${value.toLocaleString()} plays`,
                    decadeMetric === "hours" ? "Listening Time" : "Qualifying Plays",
                  ]}
                />
                <Bar dataKey={decadeMetric} fill="#38bdf8" radius={[6, 6, 0, 0]} />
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
              <HoverTooltip content="Rank by total listening hours (sum of ms_played).">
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
              {rankings.total_candidates.toLocaleString()} qualifying {entity}
            </span>
          )}
        </div>

        {loadingRankings && !rankings ? (
          <div className="loading-state">Computing rankings...</div>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th style={{ width: 38 }}>#</th>
                  <th>{entity === "artists" ? "Artist" : entity === "albums" ? "Album" : "Track"}</th>
                  <th>Genre</th>
                  <th style={{ textAlign: "right" }}>Score</th>
                  <th style={{ textAlign: "right" }}>Plays</th>
                  <th style={{ textAlign: "right" }}>Hours</th>
                  {entity !== "tracks" && <th style={{ textAlign: "right" }}>Tracks</th>}
                  <th style={{ textAlign: "right" }}>Span</th>
                  <th style={{ textAlign: "right" }}>Skip %</th>
                </tr>
              </thead>
              <tbody>
                {(rankings?.items || []).map((item, idx) => (
                  <tr
                    key={item.key}
                    className="clickable"
                    onClick={() =>
                      onInspect({
                        type: entity === "artists" ? "artist" : entity === "albums" ? "album" : "track",
                        key: item.key,
                      })
                    }
                  >
                    <td className="mono" style={{ color: "var(--text-muted)" }}>
                      {idx + 1}
                    </td>
                    <td>
                      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                        {item.image_url ? (
                          <img src={item.image_url} alt={item.name} className="thumb" />
                        ) : (
                          <div className="thumb-placeholder">{item.name.slice(0, 1).toUpperCase()}</div>
                        )}
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontWeight: 500, color: "var(--text-primary)" }}>{item.name}</div>
                          {item.subtitle && (
                            <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>{item.subtitle}</div>
                          )}
                        </div>
                      </div>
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
                    {entity !== "tracks" && (
                      <td className="mono" style={{ textAlign: "right", color: "var(--text-secondary)" }}>
                        {item.unique_tracks}
                      </td>
                    )}
                    <td className="mono" style={{ textAlign: "right", color: "var(--text-muted)", fontSize: 11.5 }}>
                      {item.first_played?.slice(0, 4)}–{item.last_played?.slice(0, 4)}
                    </td>
                    <td className="mono" style={{ textAlign: "right", color: "var(--text-secondary)" }}>
                      {Math.round(item.skip_rate * 100)}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
