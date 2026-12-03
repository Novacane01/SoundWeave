import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  ArrowDownRight,
  ArrowUpRight,
  Calendar,
  Clock,
  Compass,
  Disc3,
  ExternalLink,
  History,
  Minus,
  Radio,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import {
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
  SpotifyLiveArtist,
  SpotifyLiveOverview,
  SpotifyLiveTrack,
  SpotifyTimeRange,
} from "../types";
import type { SelectedEntity } from "./EntityDrawer";
import { UniquenessCard } from "./UniquenessCard";

interface LiveSpotifyOverviewProps {
  datasetId: number;
  timeRange: SpotifyTimeRange;
  onChangeTimeRange: (tr: SpotifyTimeRange) => void;
  cacheEpoch: number;
  onInspect: (entity: SelectedEntity) => void;
  onGoToEnrichment: () => void;
}

const TIME_WINDOWS: { id: SpotifyTimeRange; label: string; short: string }[] = [
  { id: "short_term", label: "4 Weeks", short: "4w" },
  { id: "medium_term", label: "6 Months", short: "6m" },
  { id: "long_term", label: "12 Months", short: "12m" },
];

function formatRelativeTime(iso: string): string {
  try {
    const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
    if (diffSec < 60) return "just now";
    const mins = Math.floor(diffSec / 60);
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    const days = Math.floor(hrs / 24);
    if (days < 7) return `${days}d ago`;
    return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  } catch {
    return iso;
  }
}

function formatDuration(ms: number | null): string {
  if (!ms || ms <= 0) return "—";
  const totalSec = Math.round(ms / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${s < 10 ? "0" : ""}${s}`;
}

function renderTrendBadge(
  item: Pick<SpotifyLiveArtist | SpotifyLiveTrack, "trend" | "rank_delta" | "compare_rank" | "compare_label">,
  timeRange: SpotifyTimeRange
) {
  if (item.trend === "new") {
    return (
      <span
        className="pill pill-emerald mono"
        title={item.compare_label}
        style={{ fontSize: 10, padding: "2px 6px" }}
      >
        NEW
      </span>
    );
  }
  if (timeRange === "long_term") {
    if (item.compare_rank !== null) {
      const hot = item.trend === "up";
      return (
        <span
          className="pill mono"
          title={`Ranked #${item.compare_rank} in the last 4 weeks`}
          style={{
            fontSize: 10,
            padding: "2px 6px",
            color: hot ? "#1ed760" : "#38bdf8",
            borderColor: hot ? "rgba(30,215,96,0.35)" : "rgba(56,189,248,0.3)",
            background: hot ? "rgba(30,215,96,0.12)" : "rgba(56,189,248,0.1)",
          }}
        >
          4w #{item.compare_rank}
        </span>
      );
    }
    return (
      <span
        className="mono"
        title={item.compare_label}
        style={{ fontSize: 11, color: "var(--text-muted)" }}
      >
        —
      </span>
    );
  }

  if (item.trend === "up" && item.rank_delta && item.rank_delta > 0) {
    return (
      <span
        className="mono"
        title={item.compare_label}
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 2,
          fontSize: 11,
          color: "#1ed760",
          fontWeight: 600,
        }}
      >
        <ArrowUpRight size={13} />+{item.rank_delta}
      </span>
    );
  }
  if (item.trend === "down" && item.rank_delta && item.rank_delta < 0) {
    return (
      <span
        className="mono"
        title={item.compare_label}
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 2,
          fontSize: 11,
          color: "#fb7185",
          fontWeight: 500,
        }}
      >
        <ArrowDownRight size={13} />
        {item.rank_delta}
      </span>
    );
  }
  return (
    <span
      className="mono"
      title={item.compare_label}
      style={{ display: "inline-flex", alignItems: "center", color: "var(--text-muted)", fontSize: 11 }}
    >
      <Minus size={12} />
    </span>
  );
}

export const LiveSpotifyOverview: React.FC<LiveSpotifyOverviewProps> = ({
  datasetId,
  timeRange,
  onChangeTimeRange,
  cacheEpoch,
  onInspect,
  onGoToEnrichment,
}) => {
  const [data, setData] = useState<SpotifyLiveOverview | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [syncing, setSyncing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const [entityTab, setEntityTab] = useState<"artists" | "tracks" | "albums">("artists");
  const [rightChart, setRightChart] = useState<"decades" | "popularity">("decades");
  const [genreFilter, setGenreFilter] = useState<string>("");
  const [searchQuery, setSearchQuery] = useState<string>("");

  const fetchLive = useCallback(
    async (forceRefresh = false) => {
      if (forceRefresh) {
        setSyncing(true);
      } else {
        setLoading(true);
      }
      setError(null);
      try {
        const res = await api.getSpotifyLiveOverview(timeRange, datasetId, forceRefresh);
        setData(res);
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : "Could not fetch live Spotify data.");
      } finally {
        setLoading(false);
        setSyncing(false);
      }
    },
    [timeRange, datasetId]
  );

  useEffect(() => {
    fetchLive(false);
  }, [fetchLive, cacheEpoch]);

  const filteredArtists = useMemo(() => {
    const list = data?.top_artists || [];
    const q = searchQuery.trim().toLowerCase();
    return list.filter((a) => {
      if (genreFilter && a.primary_genre !== genreFilter) return false;
      if (q && !a.name.toLowerCase().includes(q) && !a.subtitle.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [data?.top_artists, genreFilter, searchQuery]);

  const filteredTracks = useMemo(() => {
    const list = data?.top_tracks || [];
    const q = searchQuery.trim().toLowerCase();
    return list.filter((t) => {
      if (genreFilter && t.primary_genre !== genreFilter) return false;
      if (
        q &&
        !t.name.toLowerCase().includes(q) &&
        !t.subtitle.toLowerCase().includes(q) &&
        !t.album_name.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [data?.top_tracks, genreFilter, searchQuery]);

  const filteredAlbums = useMemo(() => {
    const list = data?.top_albums || [];
    const q = searchQuery.trim().toLowerCase();
    return list.filter((alb) => {
      if (genreFilter && alb.primary_genre !== genreFilter) return false;
      if (q && !alb.name.toLowerCase().includes(q) && !alb.subtitle.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [data?.top_albums, genreFilter, searchQuery]);

  if (loading && !data) {
    return (
      <div className="loading-state" style={{ flexDirection: "column", gap: 10 }}>
        <Radio size={20} color="#1ed760" />
        <span>Syncing live Spotify listening profile ({TIME_WINDOWS.find((w) => w.id === timeRange)?.label})...</span>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="card" style={{ borderColor: "rgba(251,113,133,0.35)" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, color: "#fda4af", fontSize: 13 }}>
            <AlertCircle size={16} />
            <span>{error}</span>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button className="btn" onClick={() => fetchLive(true)}>
              <RefreshCw size={13} /> Retry Sync
            </button>
            <button className="btn btn-primary" onClick={onGoToEnrichment}>
              Check Spotify Connection
            </button>
          </div>
        </div>
      </div>
    );
  }

  const k = data?.kpis;
  const broadGenres = data?.broad_genres || [];
  const decades = data?.decades || [];
  const popBuckets = data?.popularity_buckets || [];
  const hasPopularityData = popBuckets.some((b) => b.tracks > 0 || b.artists > 0);
  const recentPlays = data?.recently_played || [];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      {/* Live Window Controls & Sync Strip */}
      <div
        className="card"
        style={{
          padding: "12px 16px",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 12,
          borderColor: "rgba(30,215,96,0.28)",
          background: "linear-gradient(90deg, rgba(30,215,96,0.07), rgba(18,24,33,0.88) 45%)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <span className="pill pill-emerald">
            <span
              style={{
                width: 6,
                height: 6,
                borderRadius: "50%",
                background: "#1ed760",
                display: "inline-block",
              }}
            />
            Live Spotify · {data?.account?.display_name || "Connected"}
          </span>
          <div className="seg-control">
            {TIME_WINDOWS.map((w) => (
              <button
                key={w.id}
                className={`seg-btn ${timeRange === w.id ? "active" : ""}`}
                onClick={() => onChangeTimeRange(w.id)}
              >
                {w.label}
              </button>
            ))}
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          {data?.fetched_at && (
            <span style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
              Synced {formatRelativeTime(data.fetched_at)}
              {data.from_cache ? " (cached)" : ""}
            </span>
          )}
          <button
            className="btn"
            onClick={() => fetchLive(true)}
            disabled={syncing}
            style={{ padding: "6px 11px", fontSize: 12 }}
          >
            <RefreshCw size={13} className={syncing ? "spin-icon" : undefined} />
            {syncing ? "Syncing..." : "Sync Live Data"}
          </button>
        </div>
      </div>

      {error && (
        <div
          className="notice-banner"
          style={{
            marginBottom: 0,
            background: "rgba(251,113,133,0.1)",
            borderColor: "rgba(251,113,133,0.32)",
            color: "#fda4af",
          }}
        >
          <span>{error}</span>
        </div>
      )}

      {data?.warnings && data.warnings.length > 0 && (
        <div className="notice-banner" style={{ marginBottom: 0 }}>
          <div style={{ fontSize: 12 }}>
            <strong>Partial Spotify response:</strong> {data.warnings.join(" · ")}
          </div>
        </div>
      )}

      {/* KPI Row */}
      {k && (
        <div className="kpi-grid" style={{ marginBottom: 0 }}>
          <div className="kpi-card">
            <div className="kpi-label">
              Top Genre ({TIME_WINDOWS.find((w) => w.id === timeRange)?.short}) <Sparkles size={13} color="#1ed760" />
            </div>
            <div className="kpi-value" style={{ fontSize: k.top_genre && k.top_genre.length > 14 ? 17 : 20 }}>
              {k.top_genre || "Untagged"}
            </div>
            <div className="kpi-meta">
              {k.top_genre ? (
                <>
                  <span className="mono">{k.top_genre_share}%</span> rank-weighted share
                </>
              ) : (
                "Run Enrichment to tag artists"
              )}
            </div>
          </div>

          <div className="kpi-card">
            <div className="kpi-label">
              Uniqueness Score <Compass size={13} color="#38bdf8" />
            </div>
            <div className="kpi-value">
              {k.uniqueness_score !== null ? `${k.uniqueness_score}/100` : "—"}
            </div>
            <div className="kpi-meta">
              {k.uniqueness_score !== null ? (
                <>
                  {k.uniqueness_label} · avg pop <span className="mono">{k.avg_popularity}</span>
                </>
              ) : (
                "Sync to score via Deezer"
              )}
            </div>
          </div>

          <div className="kpi-card">
            <div className="kpi-label">
              New Since Export <Disc3 size={13} color="#a855f7" />
            </div>
            <div className="kpi-value">{k.new_discoveries_count}</div>
            <div className="kpi-meta">
              of <span className="mono">{k.top_artists_count}</span> top artists not in static export
            </div>
          </div>

          <div className="kpi-card">
            <div className="kpi-label">
              Release Era <Calendar size={13} color="#f59e0b" />
            </div>
            <div className="kpi-value">{k.median_release_year || "—"}</div>
            <div className="kpi-meta">
              median track year · <span className="mono">{k.decades_count}</span> decades
            </div>
          </div>

          <div className="kpi-card">
            <div className="kpi-label">
              Recently Played <History size={13} color="#1ed760" />
            </div>
            <div className="kpi-value">{k.recent_plays_archived.toLocaleString()}</div>
            <div className="kpi-meta">timestamped plays archived locally</div>
          </div>

          <div className="kpi-card" style={{ cursor: "pointer" }} onClick={onGoToEnrichment}>
            <div className="kpi-label">
              Genre Coverage <Clock size={13} color="#38bdf8" />
            </div>
            <div className="kpi-value">
              {k.top_artists_count > 0 ? Math.round((k.tagged_artists_count / k.top_artists_count) * 100) : 0}%
            </div>
            <div className="kpi-meta">
              <span className="mono">{k.tagged_artists_count}</span> / {k.top_artists_count} top artists tagged
            </div>
          </div>
        </div>
      )}

      {/* Charts Row */}
      <div className="grid-2">
        <div className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">Broad Genre Distribution ({data?.time_range_label})</h3>
              <p className="card-sub">
                {broadGenres.length > 0
                  ? "Rank-weighted across your Spotify Top 50 · click a bar to filter rankings below"
                  : "Enrich artist genres in Datasets & Spotify to populate genre shares"}
              </p>
            </div>
            {genreFilter && (
              <button
                className="pill pill-emerald"
                style={{ cursor: "pointer" }}
                onClick={() => setGenreFilter("")}
              >
                {genreFilter} <X size={11} />
              </button>
            )}
          </div>
          {broadGenres.length > 0 ? (
            <div style={{ height: 250, width: "100%" }}>
              <ResponsiveContainer>
                <BarChart data={broadGenres.slice(0, 10)} layout="vertical" margin={{ left: 14, right: 16 }}>
                  <CartesianGrid stroke="rgba(255,255,255,0.05)" horizontal={false} />
                  <XAxis type="number" unit="%" tick={{ fill: "#64748b", fontSize: 11 }} />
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
                    formatter={(value: number, _name: string, props: { payload?: { artists?: number } }) => [
                      `${value}% (${props?.payload?.artists ?? 0} artists)`,
                      "Weighted Share",
                    ]}
                  />
                  <Bar
                    dataKey="share"
                    radius={[0, 5, 5, 0]}
                    cursor="pointer"
                    onClick={(barData) =>
                      barData?.genre &&
                      setGenreFilter((prev) => (prev === barData.genre ? "" : barData.genre))
                    }
                  >
                    {broadGenres.slice(0, 10).map((entry, idx) => (
                      <Cell
                        key={entry.genre}
                        fill={colorForGenre(entry.genre, idx)}
                        fillOpacity={!genreFilter || genreFilter === entry.genre ? 1 : 0.35}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="loading-state" style={{ flexDirection: "column", gap: 10 }}>
              <span style={{ color: "var(--text-muted)" }}>
                Spotify Dev Mode omits artist genres — use cached MusicBrainz/iTunes/Last.fm tags.
              </span>
              <button className="btn btn-primary" onClick={onGoToEnrichment}>
                <Sparkles size={14} /> Open Enrichment Manager
              </button>
            </div>
          )}
        </div>

        <div className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">
                {rightChart === "decades" ? "Release Decade Spread" : "Popularity & Uniqueness Spectrum"}
              </h3>
              <p className="card-sub">
                {rightChart === "decades"
                  ? "Release eras of your Top 50 tracks in this window"
                  : "How mainstream vs. underground your Top 50 tracks are (Spotify 0–100 score)"}
              </p>
            </div>
            <div className="seg-control">
              <button
                className={`seg-btn ${rightChart === "decades" ? "active" : ""}`}
                onClick={() => setRightChart("decades")}
              >
                Decades
              </button>
              <button
                className={`seg-btn ${rightChart === "popularity" ? "active" : ""}`}
                onClick={() => setRightChart("popularity")}
              >
                Popularity
              </button>
            </div>
          </div>

          {rightChart === "decades" ? (
            decades.length > 0 ? (
              <div style={{ height: 250, width: "100%" }}>
                <ResponsiveContainer>
                  <BarChart data={decades} margin={{ left: 0, right: 12, top: 8 }}>
                    <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} />
                    <XAxis dataKey="decade" tick={{ fill: "#cbd5e1", fontSize: 11.5 }} />
                    <YAxis allowDecimals={false} tick={{ fill: "#64748b", fontSize: 11 }} width={34} />
                    <Tooltip
                      contentStyle={{
                        background: "#0f1520",
                        border: "1px solid rgba(255,255,255,0.14)",
                        borderRadius: 10,
                        fontSize: 12,
                      }}
                      formatter={(value: number) => [`${value} tracks`, "In Top 50"]}
                    />
                    <Bar dataKey="tracks" fill="#38bdf8" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="loading-state">No release dates available for this window.</div>
            )
          ) : hasPopularityData ? (
            <div style={{ height: 250, width: "100%" }}>
              <ResponsiveContainer>
                <BarChart data={popBuckets} margin={{ left: 0, right: 12, top: 8 }}>
                  <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} />
                  <XAxis dataKey="bucket" tick={{ fill: "#cbd5e1", fontSize: 10.5 }} />
                  <YAxis allowDecimals={false} tick={{ fill: "#64748b", fontSize: 11 }} width={34} />
                  <Tooltip
                    contentStyle={{
                      background: "#0f1520",
                      border: "1px solid rgba(255,255,255,0.14)",
                      borderRadius: 10,
                      fontSize: 12,
                    }}
                  />
                  <Bar dataKey="tracks" name="Top Tracks" fill="#1ed760" radius={[5, 5, 0, 0]} />
                  <Bar dataKey="artists" name="Top Artists" fill="#a855f7" radius={[5, 5, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="loading-state">Click Sync Live Data to score popularity via Deezer.</div>
          )}
        </div>
      </div>

      {/* Flushed-Out Uniqueness Score & Hidden Gems Breakdown */}
      <UniquenessCard
        profile={data?.uniqueness}
        mode="live"
        popularitySource={k?.popularity_source}
        onInspect={onInspect}
        onGoToEnrichment={onGoToEnrichment}
      />

      {/* Live Rankings Table */}
      <div className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">Live Spotify Rankings · {data?.time_range_label}</h3>
            <p className="card-sub">
              {entityTab === "albums"
                ? "Derived from your Top 50 tracks grouped by album · click rows present in your export to inspect full history"
                : timeRange === "long_term"
                ? "Spotify's top 50 with recent 4-week momentum badges · click items in your export to open full history"
                : "Spotify's top 50 with rank shifts compared against your 12-month baseline"}
            </p>
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
            <div style={{ position: "relative" }}>
              <Search
                size={13}
                color="#64748b"
                style={{ position: "absolute", left: 9, top: "50%", transform: "translateY(-50%)" }}
              />
              <input
                className="input"
                style={{ paddingLeft: 28, width: 190 }}
                placeholder={`Filter ${entityTab}...`}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>

            <div className="seg-control">
              {(["artists", "tracks", "albums"] as const).map((tab) => (
                <button
                  key={tab}
                  className={`seg-btn ${entityTab === tab ? "active" : ""}`}
                  onClick={() => setEntityTab(tab)}
                  style={{ textTransform: "capitalize" }}
                >
                  {tab}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div style={{ overflowX: "auto" }}>
          {entityTab === "artists" && (
            <table className="data-table">
              <thead>
                <tr>
                  <th style={{ width: 38 }}>#</th>
                  <th style={{ width: 78 }}>{timeRange === "long_term" ? "4w Pulse" : "vs 12m"}</th>
                  <th>Artist</th>
                  <th>Genre</th>
                  <th style={{ textAlign: "right" }}>Popularity</th>
                  <th style={{ textAlign: "right" }}>In Static Export</th>
                  <th style={{ width: 36 }} />
                </tr>
              </thead>
              <tbody>
                {filteredArtists.map((a) => (
                  <tr
                    key={a.id}
                    className={a.in_static_dataset && a.entity_key ? "clickable" : undefined}
                    onClick={() => {
                      if (a.in_static_dataset && a.entity_key) {
                        onInspect({ type: "artist", key: a.entity_key });
                      }
                    }}
                  >
                    <td className="mono" style={{ color: "var(--text-muted)" }}>
                      {a.rank}
                    </td>
                    <td>{renderTrendBadge(a, timeRange)}</td>
                    <td>
                      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                        {a.image_url ? (
                          <img src={a.image_url} alt={a.name} className="thumb" style={{ borderRadius: "50%" }} />
                        ) : (
                          <div className="thumb-placeholder" style={{ borderRadius: "50%" }}>
                            {a.name.slice(0, 1).toUpperCase()}
                          </div>
                        )}
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontWeight: 500, color: "var(--text-primary)" }}>{a.name}</div>
                          {a.subtitle && (
                            <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>{a.subtitle}</div>
                          )}
                        </div>
                      </div>
                    </td>
                    <td>
                      <span
                        className="pill"
                        style={{
                          borderColor:
                            a.primary_genre !== "Unclassified"
                              ? `${colorForGenre(a.primary_genre)}55`
                              : undefined,
                          color:
                            a.primary_genre !== "Unclassified"
                              ? colorForGenre(a.primary_genre)
                              : "var(--text-muted)",
                        }}
                      >
                        {a.primary_genre}
                      </span>
                    </td>
                    <td className="mono" style={{ textAlign: "right", color: "var(--text-secondary)" }}>
                      {a.popularity !== null ? a.popularity : "—"}
                    </td>
                    <td style={{ textAlign: "right" }}>
                      {a.in_static_dataset ? (
                        <span className="mono" style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                          {a.static_plays.toLocaleString()} plays
                        </span>
                      ) : (
                        <span className="pill pill-emerald" style={{ fontSize: 10.5 }}>
                          New!
                        </span>
                      )}
                    </td>
                    <td style={{ textAlign: "right" }}>
                      {a.spotify_url && (
                        <a
                          href={a.spotify_url}
                          target="_blank"
                          rel="noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          title="Open in Spotify"
                          style={{ color: "var(--text-muted)" }}
                        >
                          <ExternalLink size={13} />
                        </a>
                      )}
                    </td>
                  </tr>
                ))}
                {filteredArtists.length === 0 && (
                  <tr>
                    <td colSpan={7} style={{ textAlign: "center", color: "var(--text-muted)", padding: 24 }}>
                      No matching artists in this window.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}

          {entityTab === "tracks" && (
            <table className="data-table">
              <thead>
                <tr>
                  <th style={{ width: 38 }}>#</th>
                  <th style={{ width: 78 }}>{timeRange === "long_term" ? "4w Pulse" : "vs 12m"}</th>
                  <th>Track</th>
                  <th>Genre</th>
                  <th style={{ textAlign: "right" }}>Year</th>
                  <th style={{ textAlign: "right" }}>Popularity</th>
                  <th style={{ textAlign: "right" }}>In Static Export</th>
                  <th style={{ width: 36 }} />
                </tr>
              </thead>
              <tbody>
                {filteredTracks.map((t) => (
                  <tr
                    key={t.id}
                    className={t.in_static_dataset && t.entity_key ? "clickable" : undefined}
                    onClick={() => {
                      if (t.in_static_dataset && t.entity_key) {
                        onInspect({ type: "track", key: t.entity_key });
                      }
                    }}
                  >
                    <td className="mono" style={{ color: "var(--text-muted)" }}>
                      {t.rank}
                    </td>
                    <td>{renderTrendBadge(t, timeRange)}</td>
                    <td>
                      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                        {t.image_url ? (
                          <img src={t.image_url} alt={t.name} className="thumb" />
                        ) : (
                          <div className="thumb-placeholder">{t.name.slice(0, 1).toUpperCase()}</div>
                        )}
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontWeight: 500, color: "var(--text-primary)" }}>{t.name}</div>
                          <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                            {t.subtitle} · {t.album_name}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td>
                      <span
                        className="pill"
                        style={{
                          borderColor:
                            t.primary_genre !== "Unclassified"
                              ? `${colorForGenre(t.primary_genre)}55`
                              : undefined,
                          color:
                            t.primary_genre !== "Unclassified"
                              ? colorForGenre(t.primary_genre)
                              : "var(--text-muted)",
                        }}
                      >
                        {t.primary_genre}
                      </span>
                    </td>
                    <td className="mono" style={{ textAlign: "right", color: "var(--text-muted)" }}>
                      {t.release_year || "—"}
                    </td>
                    <td className="mono" style={{ textAlign: "right", color: "var(--text-secondary)" }}>
                      {t.popularity !== null ? t.popularity : "—"}
                    </td>
                    <td style={{ textAlign: "right" }}>
                      {t.in_static_dataset ? (
                        <span className="mono" style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                          {t.static_plays.toLocaleString()} plays
                        </span>
                      ) : (
                        <span className="pill pill-emerald" style={{ fontSize: 10.5 }}>
                          New!
                        </span>
                      )}
                    </td>
                    <td style={{ textAlign: "right" }}>
                      {t.spotify_url && (
                        <a
                          href={t.spotify_url}
                          target="_blank"
                          rel="noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          title="Open in Spotify"
                          style={{ color: "var(--text-muted)" }}
                        >
                          <ExternalLink size={13} />
                        </a>
                      )}
                    </td>
                  </tr>
                ))}
                {filteredTracks.length === 0 && (
                  <tr>
                    <td colSpan={8} style={{ textAlign: "center", color: "var(--text-muted)", padding: 24 }}>
                      No matching tracks in this window.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}

          {entityTab === "albums" && (
            <table className="data-table">
              <thead>
                <tr>
                  <th style={{ width: 38 }}>#</th>
                  <th>Album</th>
                  <th>Genre</th>
                  <th style={{ textAlign: "right" }}>Top-50 Tracks</th>
                  <th style={{ textAlign: "right" }}>Best Track</th>
                  <th style={{ textAlign: "right" }}>Year</th>
                  <th style={{ textAlign: "right" }}>In Static Export</th>
                  <th style={{ width: 36 }} />
                </tr>
              </thead>
              <tbody>
                {filteredAlbums.map((alb) => (
                  <tr
                    key={alb.id}
                    className={alb.in_static_dataset && alb.entity_key ? "clickable" : undefined}
                    onClick={() => {
                      if (alb.in_static_dataset && alb.entity_key) {
                        onInspect({ type: "album", key: alb.entity_key });
                      }
                    }}
                  >
                    <td className="mono" style={{ color: "var(--text-muted)" }}>
                      {alb.rank}
                    </td>
                    <td>
                      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                        {alb.image_url ? (
                          <img src={alb.image_url} alt={alb.name} className="thumb" />
                        ) : (
                          <div className="thumb-placeholder">{alb.name.slice(0, 1).toUpperCase()}</div>
                        )}
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontWeight: 500, color: "var(--text-primary)" }}>{alb.name}</div>
                          <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>{alb.subtitle}</div>
                        </div>
                      </div>
                    </td>
                    <td>
                      <span
                        className="pill"
                        style={{
                          borderColor:
                            alb.primary_genre !== "Unclassified"
                              ? `${colorForGenre(alb.primary_genre)}55`
                              : undefined,
                          color:
                            alb.primary_genre !== "Unclassified"
                              ? colorForGenre(alb.primary_genre)
                              : "var(--text-muted)",
                        }}
                      >
                        {alb.primary_genre}
                      </span>
                    </td>
                    <td className="mono" style={{ textAlign: "right", color: "var(--accent-emerald)", fontWeight: 600 }}>
                      {alb.track_count}
                    </td>
                    <td className="mono" style={{ textAlign: "right", color: "var(--text-secondary)" }}>
                      #{alb.best_track_rank}
                    </td>
                    <td className="mono" style={{ textAlign: "right", color: "var(--text-muted)" }}>
                      {alb.release_year || "—"}
                    </td>
                    <td style={{ textAlign: "right" }}>
                      {alb.in_static_dataset ? (
                        <span className="mono" style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                          {alb.static_plays.toLocaleString()} plays
                        </span>
                      ) : (
                        <span className="pill pill-emerald" style={{ fontSize: 10.5 }}>
                          New!
                        </span>
                      )}
                    </td>
                    <td style={{ textAlign: "right" }}>
                      {alb.spotify_url && (
                        <a
                          href={alb.spotify_url}
                          target="_blank"
                          rel="noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          title="Open in Spotify"
                          style={{ color: "var(--text-muted)" }}
                        >
                          <ExternalLink size={13} />
                        </a>
                      )}
                    </td>
                  </tr>
                ))}
                {filteredAlbums.length === 0 && (
                  <tr>
                    <td colSpan={8} style={{ textAlign: "center", color: "var(--text-muted)", padding: 24 }}>
                      No matching albums in this window.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Recently Played Feed */}
      <div className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">
              <History size={15} color="#1ed760" /> Recently Played Feed
            </h3>
            <p className="card-sub">
              Live timestamped plays from Spotify — automatically archived in SQLite each time you sync
            </p>
          </div>
          <span className="pill mono">{k?.recent_plays_archived.toLocaleString() || 0} plays archived</span>
        </div>

        {recentPlays.length > 0 ? (
          <div style={{ maxHeight: 340, overflowY: "auto" }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Track</th>
                  <th>Album</th>
                  <th style={{ textAlign: "right" }}>Length</th>
                  <th style={{ textAlign: "right" }}>Played</th>
                  <th style={{ width: 32 }} />
                </tr>
              </thead>
              <tbody>
                {recentPlays.map((p) => (
                  <tr key={`${p.played_at}-${p.track_id}`}>
                    <td>
                      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                        {p.album_image_url ? (
                          <img src={p.album_image_url} alt={p.track_name} className="thumb" />
                        ) : (
                          <div className="thumb-placeholder">{p.track_name.slice(0, 1).toUpperCase()}</div>
                        )}
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontWeight: 500, color: "var(--text-primary)" }}>{p.track_name}</div>
                          <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>{p.artist_name}</div>
                        </div>
                      </div>
                    </td>
                    <td style={{ color: "var(--text-secondary)", fontSize: 12.5 }}>{p.album_name || "—"}</td>
                    <td className="mono" style={{ textAlign: "right", color: "var(--text-muted)", fontSize: 12 }}>
                      {formatDuration(p.duration_ms)}
                    </td>
                    <td
                      className="mono"
                      style={{ textAlign: "right", color: "var(--text-secondary)", fontSize: 11.5 }}
                      title={new Date(p.played_at).toLocaleString()}
                    >
                      {formatRelativeTime(p.played_at)}
                    </td>
                    <td style={{ textAlign: "right" }}>
                      {p.track_url && (
                        <a
                          href={p.track_url}
                          target="_blank"
                          rel="noreferrer"
                          title="Open in Spotify"
                          style={{ color: "var(--text-muted)" }}
                        >
                          <ExternalLink size={13} />
                        </a>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="loading-state" style={{ minHeight: 110 }}>
            No recently played tracks returned yet. Play a track on Spotify and click Sync Live Data!
          </div>
        )}
      </div>
    </div>
  );
};
