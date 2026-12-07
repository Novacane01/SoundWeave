import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowUpRight,
  Clock,
  Compass,
  ExternalLink,
  Flame,
  Heart,
  RefreshCw,
  Snowflake,
  Sparkles,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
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
import type { SpotifyLiveHabitsResponse } from "../types";
import type { SelectedEntity } from "./EntityDrawer";
import { InfoTip } from "./Tooltip";

interface LiveSpotifyHabitsProps {
  datasetId?: number;
  cacheEpoch: number;
  onInspect: (entity: SelectedEntity) => void;
}

const DAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function formatSec(sec: number | null | undefined): string {
  if (!sec || sec <= 0) return "—";
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return `${m}:${s < 10 ? "0" : ""}${s}`;
}

export const LiveSpotifyHabits: React.FC<LiveSpotifyHabitsProps> = ({
  datasetId,
  cacheEpoch,
  onInspect,
}) => {
  const [data, setData] = useState<SpotifyLiveHabitsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [turnoverView, setTurnoverView] = useState<"export" | "12m">("export");
  const [hoveredCell, setHoveredCell] = useState<{
    day: number;
    hour: number;
    plays: number;
    hours: number;
  } | null>(null);

  const reqIdRef = useRef(0);

  const fetchHabits = useCallback(
    async (forceRefresh = false) => {
      const reqId = ++reqIdRef.current;
      if (forceRefresh) {
        setSyncing(true);
      } else {
        setLoading(true);
      }
      setError(null);
      try {
        const res = await api.getSpotifyLiveHabits(datasetId, forceRefresh);
        if (reqId !== reqIdRef.current) return;
        setData(res);
      } catch (err: unknown) {
        if (reqId !== reqIdRef.current) return;
        setError(err instanceof Error ? err.message : "Could not load live Spotify habits.");
      } finally {
        if (reqId === reqIdRef.current) {
          setLoading(false);
          setSyncing(false);
        }
      }
    },
    [datasetId]
  );

  useEffect(() => {
    fetchHabits(false);
  }, [fetchHabits, cacheEpoch]);

  const heatmapLookup = useMemo(() => {
    const map = new Map<string, { plays: number; hours: number }>();
    let maxVal = 1;
    for (const c of data?.heatmap || []) {
      map.set(`${c.day}-${c.hour}`, { plays: c.plays, hours: c.hours });
      if (c.plays > maxVal) maxVal = c.plays;
    }
    return { map, maxVal };
  }, [data?.heatmap]);

  if (loading && !data) {
    return <div className="loading-state">Analyzing live Spotify listening habits &amp; momentum...</div>;
  }

  if (error && !data) {
    return (
      <div className="card" style={{ borderColor: "rgba(251,113,133,0.35)" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
          <span style={{ display: "flex", alignItems: "center", gap: 8, color: "#fda4af", fontSize: 13 }}>
            <AlertCircle size={15} /> {error}
          </span>
          <button className="btn" onClick={() => fetchHabits(true)}>
            <RefreshCw size={13} /> Retry
          </button>
        </div>
      </div>
    );
  }

  if (!data || !data.connected) return null;

  const archivedCount = data.recent_plays_archived || 0;
  const sessions = data.sessions || { total_sessions: 0, avg_minutes: 0, longest_minutes: 0, histogram: [] };
  const turnover = data.window_turnover || [];
  const rising = data.rising_obsessions || [];
  const cooling = data.cooling_staples || [];
  const trackLength = data.track_length;
  const savedLib = data.saved_library;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      {/* Live Habits Header Strip */}
      <div
        className="card"
        style={{
          padding: "12px 16px",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 12,
          borderColor: "var(--accent-border)",
          background: "var(--bg-surface)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", fontSize: 12.5 }}>
          <span className="pill pill-emerald">Live Spotify Habits</span>
          <span style={{ color: "var(--text-secondary)" }}>
            <strong className="mono">{archivedCount.toLocaleString()}</strong> timestamped plays archived ·{" "}
            <strong className="mono">{savedLib?.total_fetched || 0}</strong> recent saved tracks
            <span style={{ color: "var(--text-muted)" }}>
              {" "}
              (Spotify Web API omits skip/shuffle/device logs)
            </span>
          </span>
        </div>
        <button
          className="btn"
          onClick={() => fetchHabits(true)}
          disabled={syncing}
          style={{ padding: "5px 10px", fontSize: 12 }}
        >
          <RefreshCw size={13} className={syncing ? "spin-icon" : undefined} />
          {syncing ? "Syncing..." : "Sync Live Data"}
        </button>
      </div>

      {/* Circadian Listening Heatmap (from archived live recent plays) */}
      <div className="refetch-surface" style={{ display: "flex", flexDirection: "column", gap: 18 }}>
        <RefetchBar active={loading || syncing} label="Updating live habits" />
        <div
          className={loading || syncing ? "content-updating" : undefined}
          aria-busy={loading || syncing}
          style={{ display: "flex", flexDirection: "column", gap: 18 }}
        >
      <div className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">
              <Flame size={16} color="var(--accent)" /> Live Circadian Rhythm (UTC Hour × Day of Week)
            </h3>
            <p className="card-sub">
              {hoveredCell
                ? `${DAY_LABELS[hoveredCell.day]} at ${String(hoveredCell.hour).padStart(2, "0")}:00 — ${hoveredCell.plays} plays (${hoveredCell.hours} hrs)`
                : `Computed from ${archivedCount.toLocaleString()} locally archived Spotify plays (grows each time you sync)`}
            </p>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 12, fontSize: 12, color: "var(--text-secondary)" }}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
              Sessions: <strong className="mono">{sessions.total_sessions}</strong>
              <InfoTip content="Consecutive archived Spotify plays separated by 30 minutes or less." />
            </span>
            <span>
              Avg: <strong className="mono">{sessions.avg_minutes}m</strong>
            </span>
            <span>
              Longest: <strong className="mono">{Math.round(sessions.longest_minutes)}m</strong>
            </span>
          </div>
        </div>

        <div style={{ overflowX: "auto" }}>
          <div style={{ minWidth: 640 }}>
            <div style={{ display: "grid", gridTemplateColumns: "46px repeat(24, 1fr)", gap: 3, marginBottom: 4 }}>
              <div />
              {Array.from({ length: 24 }, (_, h) => (
                <div key={h} className="mono" style={{ fontSize: 10, textAlign: "center", color: "var(--text-muted)" }}>
                  {h % 2 === 0 ? String(h).padStart(2, "0") : ""}
                </div>
              ))}
            </div>
            {DAY_LABELS.map((dayLabel, dIdx) => (
              <div
                key={dayLabel}
                style={{ display: "grid", gridTemplateColumns: "46px repeat(24, 1fr)", gap: 3, marginBottom: 3 }}
              >
                <div style={{ fontSize: 11.5, color: "var(--text-secondary)", display: "flex", alignItems: "center" }}>
                  {dayLabel}
                </div>
                {Array.from({ length: 24 }, (_, h) => {
                  const cell = heatmapLookup.map.get(`${dIdx}-${h}`) || { plays: 0, hours: 0 };
                  const intensity = cell.plays / heatmapLookup.maxVal;
                  const bg =
                    cell.plays === 0
                      ? "rgba(245, 241, 234, 0.035)"
                      : `rgba(52, 199, 123, ${(0.18 + intensity * 0.82).toFixed(2)})`;
                  return (
                    <button
                      key={h}
                      type="button"
                      aria-label={`${dayLabel} ${String(h).padStart(2, "0")}:00 — ${cell.plays} plays, ${cell.hours} hours`}
                      onMouseEnter={() => setHoveredCell({ day: dIdx, hour: h, plays: cell.plays, hours: cell.hours })}
                      onMouseLeave={() => setHoveredCell(null)}
                      onFocus={() => setHoveredCell({ day: dIdx, hour: h, plays: cell.plays, hours: cell.hours })}
                      onBlur={() => setHoveredCell(null)}
                      style={{
                        height: 24,
                        padding: 0,
                        borderRadius: 4,
                        background: bg,
                        border:
                          hoveredCell?.day === dIdx && hoveredCell?.hour === h
                            ? "1px solid var(--ink-primary)"
                            : "1px solid rgba(245, 241, 234, 0.04)",
                        cursor: "crosshair",
                      }}
                    />
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Discovery / Turnover + Track Length Habits */}
      <div className="grid-2">
        <div className="card" style={{ display: "flex", flexDirection: "column" }}>
          <div className="card-header" style={{ alignItems: "flex-start", flexWrap: "nowrap" }}>
            <div style={{ flex: "1 1 auto", minWidth: 0 }}>
              <h3 className="card-title">
                <Compass size={16} color="var(--accent-cyan)" /> Artist Discovery &amp; Taste Turnover
              </h3>
              <p className="card-sub" style={{ minHeight: "2.8em" }}>
                {turnoverView === "export"
                  ? "Top 50 artists in each window: brand new since your static export vs. returning"
                  : "Top 50 artists in 6m & 4w: new entries vs. core Last-12-Months staples"}
              </p>
            </div>
            <div className="seg-control" style={{ flexShrink: 0 }}>
              <button
                className={`seg-btn ${turnoverView === "export" ? "active" : ""}`}
                onClick={() => setTurnoverView("export")}
              >
                vs Export
              </button>
              <button
                className={`seg-btn ${turnoverView === "12m" ? "active" : ""}`}
                onClick={() => setTurnoverView("12m")}
              >
                vs 12m Core
              </button>
            </div>
          </div>

          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: 14,
              alignItems: "center",
              fontSize: 11.5,
              color: "var(--text-secondary)",
              marginBottom: 8,
            }}
          >
            {turnoverView === "export" ? (
              <>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                  <span style={{ width: 9, height: 9, borderRadius: 2, background: "#34c77b" }} />
                  New Since Export
                </span>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                  <span style={{ width: 9, height: 9, borderRadius: 2, background: "#5da9e9" }} />
                  In Static Export
                </span>
              </>
            ) : (
              <>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                  <span style={{ width: 9, height: 9, borderRadius: 2, background: "#b48cf2" }} />
                  New vs 12m
                </span>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                  <span style={{ width: 9, height: 9, borderRadius: 2, background: "#5da9e9" }} />
                  12m Core Staples
                </span>
              </>
            )}
          </div>

          <div style={{ height: 240, width: "100%", marginTop: "auto" }}>
            <ResponsiveContainer>
              <BarChart data={turnover}>
                <CartesianGrid stroke={CHART_GRID_STROKE} vertical={false} />
                <XAxis dataKey="window" tick={CHART_AXIS_TICK} />
                <YAxis allowDecimals={false} tick={CHART_AXIS_TICK} width={36} />
                <Tooltip
                  cursor={CHART_BAR_CURSOR}
                  contentStyle={CHART_TOOLTIP_STYLE}
                  itemStyle={CHART_TOOLTIP_ITEM_STYLE}
                  labelStyle={CHART_TOOLTIP_LABEL_STYLE}
                />
                {turnoverView === "export" ? (
                  <>
                    <Bar dataKey="new_since_export" name="New Since Export" stackId="a" fill="#34c77b" />
                    <Bar
                      dataKey="returning_from_export"
                      name="In Static Export"
                      stackId="a"
                      fill="#5da9e9"
                      radius={[4, 4, 0, 0]}
                    />
                  </>
                ) : (
                  <>
                    <Bar dataKey="new_vs_12m" name="New vs 12m" stackId="a" fill="#b48cf2" />
                    <Bar
                      dataKey="core_12m"
                      name="12m Core Staples"
                      stackId="a"
                      fill="#5da9e9"
                      radius={[4, 4, 0, 0]}
                    />
                  </>
                )}
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="card" style={{ display: "flex", flexDirection: "column" }}>
          <div className="card-header">
            <div>
              <h3 className="card-title">
                <Clock size={15} color="#a855f7" /> Track Length Habits (Last 12 Months)
              </h3>
              <p className="card-sub">
                Avg <span className="mono">{formatSec(trackLength?.avg_seconds)}</span> · Median{" "}
                <span className="mono">{formatSec(trackLength?.median_seconds)}</span> ·{" "}
                <span className="mono">{trackLength?.explicit_pct ?? 0}%</span> explicit across Top 50 tracks
              </p>
            </div>
          </div>
          <div style={{ height: 240, width: "100%", marginTop: "auto" }}>
            <ResponsiveContainer>
              <BarChart data={trackLength?.distribution || []}>
                <CartesianGrid stroke={CHART_GRID_STROKE} vertical={false} />
                <XAxis dataKey="bucket" tick={CHART_AXIS_TICK} />
                <YAxis allowDecimals={false} tick={CHART_AXIS_TICK} width={36} />
                <Tooltip
                  cursor={CHART_BAR_CURSOR}
                  contentStyle={CHART_TOOLTIP_STYLE}
                  itemStyle={CHART_TOOLTIP_ITEM_STYLE}
                  labelStyle={CHART_TOOLTIP_LABEL_STYLE}
                  formatter={(v: number) => [`${v} tracks`, "Top 50 (12m)"]}
                />
                <Bar dataKey="tracks" fill="#b48cf2" radius={[5, 5, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Rising Obsessions & Cooling-Off Staples */}
      <div className="grid-2">
        <div className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">
                <Sparkles size={15} color="var(--accent)" /> Rising Obsessions (4 Weeks vs 12 Months)
              </h3>
              <p className="card-sub">Biggest rank climbers &amp; new entries surging in your recent listening</p>
            </div>
          </div>
          {rising.length > 0 ? (
            <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Artist</th>
                  <th>Genre</th>
                  <th style={{ textAlign: "end" }}>4w Rank</th>
                  <th style={{ textAlign: "end" }}>Momentum</th>
                </tr>
              </thead>
              <tbody>
                {rising.map((a) => (
                  <tr
                    key={a.name}
                    className={a.in_static_dataset && a.entity_key ? "clickable" : undefined}
                    onClick={() => {
                      if (a.in_static_dataset && a.entity_key) {
                        onInspect({ type: "artist", key: a.entity_key });
                      }
                    }}
                  >
                    <td>
                      {a.in_static_dataset && a.entity_key ? (
                        <button
                          type="button"
                          className="row-action-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            onInspect({ type: "artist", key: a.entity_key! });
                          }}
                        >
                          <ArtworkImg
                            src={a.image_url}
                            fallbackLabel={a.name}
                            style={{ borderRadius: "50%" }}
                          />
                          <span style={{ fontWeight: 500 }}>{a.name}</span>
                        </button>
                      ) : (
                        <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
                          <ArtworkImg
                            src={a.image_url}
                            fallbackLabel={a.name}
                            style={{ borderRadius: "50%" }}
                          />
                          <span style={{ fontWeight: 500 }}>{a.name}</span>
                        </div>
                      )}
                    </td>
                    <td>
                      <span
                        className="pill"
                        style={{
                          fontSize: 10.5,
                          color: a.primary_genre !== "Unclassified" ? colorForGenre(a.primary_genre) : "var(--ink-muted)",
                        }}
                      >
                        {a.primary_genre}
                      </span>
                    </td>
                    <td className="mono" style={{ textAlign: "end" }}>#{a.rank_4w}</td>
                    <td style={{ textAlign: "end" }}>
                      {a.status === "NEW" ? (
                        <span className="pill pill-emerald mono" style={{ fontSize: 10.5 }}>NEW</span>
                      ) : (
                        <span
                          className="mono"
                          style={{ display: "inline-flex", alignItems: "center", gap: 2, color: "var(--accent)", fontWeight: 600 }}
                        >
                          <ArrowUpRight size={13} />
                          {a.status}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          ) : (
            <div className="loading-state" style={{ minHeight: 120 }}>
              Your 4-week and 12-month top artists are tightly aligned right now.
            </div>
          )}
        </div>

        <div className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">
                <Snowflake size={15} color="#5da9e9" /> Cooling-Off Staples
              </h3>
              <p className="card-sub">Top Last-12-Months artists absent from your Last 4 Weeks top 50</p>
            </div>
          </div>
          {cooling.length > 0 ? (
            <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Artist</th>
                  <th>Genre</th>
                  <th style={{ textAlign: "end" }}>12m Rank</th>
                  <th style={{ textAlign: "end" }}>In Export</th>
                </tr>
              </thead>
              <tbody>
                {cooling.map((a) => (
                  <tr
                    key={a.name}
                    className={a.in_static_dataset && a.entity_key ? "clickable" : undefined}
                    onClick={() => {
                      if (a.in_static_dataset && a.entity_key) {
                        onInspect({ type: "artist", key: a.entity_key });
                      }
                    }}
                  >
                    <td>
                      {a.in_static_dataset && a.entity_key ? (
                        <button
                          type="button"
                          className="row-action-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            onInspect({ type: "artist", key: a.entity_key! });
                          }}
                        >
                          <ArtworkImg
                            src={a.image_url}
                            fallbackLabel={a.name}
                            style={{ borderRadius: "50%" }}
                          />
                          <span style={{ fontWeight: 500 }}>{a.name}</span>
                        </button>
                      ) : (
                        <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
                          <ArtworkImg
                            src={a.image_url}
                            fallbackLabel={a.name}
                            style={{ borderRadius: "50%" }}
                          />
                          <span style={{ fontWeight: 500 }}>{a.name}</span>
                        </div>
                      )}
                    </td>
                    <td>
                      <span
                        className="pill"
                        style={{
                          fontSize: 10.5,
                          color: a.primary_genre !== "Unclassified" ? colorForGenre(a.primary_genre) : "var(--ink-muted)",
                        }}
                      >
                        {a.primary_genre}
                      </span>
                    </td>
                    <td className="mono" style={{ textAlign: "end", color: "var(--accent-amber)" }}>
                      #{a.rank_12m}
                    </td>
                    <td className="mono" style={{ textAlign: "end", color: "var(--ink-secondary)", fontSize: 12 }}>
                      {a.in_static_dataset ? `${a.static_plays.toLocaleString()} plays` : "New in 12m"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          ) : (
            <div className="loading-state" style={{ minHeight: 120 }}>
              Every top 12-month artist is still active in your 4-week rotation!
            </div>
          )}
        </div>
      </div>

      {/* Session Histogram + Saved Library Activity */}
      <div className="grid-2">
        <div className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">Recent Session Durations</h3>
              <p className="card-sub">Continuous listening sessions across your archived Spotify plays</p>
            </div>
          </div>
          <div style={{ height: 210, width: "100%" }}>
            <ResponsiveContainer>
              <BarChart data={sessions.histogram}>
                <CartesianGrid stroke={CHART_GRID_STROKE} vertical={false} />
                <XAxis dataKey="bucket" tick={CHART_AXIS_TICK} />
                <YAxis allowDecimals={false} tick={CHART_AXIS_TICK} width={36} />
                <Tooltip
                  cursor={CHART_BAR_CURSOR}
                  contentStyle={CHART_TOOLTIP_STYLE}
                  itemStyle={CHART_TOOLTIP_ITEM_STYLE}
                  labelStyle={CHART_TOOLTIP_LABEL_STYLE}
                />
                <Bar dataKey="sessions" fill="#5da9e9" radius={[5, 5, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">
                <Heart size={15} color="#fb7185" /> Recently Saved Tracks
              </h3>
              <p className="card-sub">Latest additions to your Spotify Liked Songs library</p>
            </div>
          </div>
          {savedLib && savedLib.recent_tracks.length > 0 ? (
            <div style={{ maxHeight: 230, overflowY: "auto" }}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Track</th>
                    <th style={{ textAlign: "right" }}>Saved On</th>
                    <th style={{ width: 28 }} />
                  </tr>
                </thead>
                <tbody>
                  {savedLib.recent_tracks.map((t, idx) => (
                    <tr key={`${t.added_at}-${idx}`}>
                      <td>
                        <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
                          {t.image_url ? (
                            <img src={t.image_url} alt={t.track_name} className="thumb" />
                          ) : (
                            <div className="thumb-placeholder">{t.track_name.slice(0, 1).toUpperCase()}</div>
                          )}
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: 500, fontSize: 12.5 }}>{t.track_name}</div>
                            <div style={{ fontSize: 11, color: "var(--text-muted)" }}>{t.artist_name}</div>
                          </div>
                        </div>
                      </td>
                      <td className="mono" style={{ textAlign: "right", fontSize: 11.5, color: "var(--text-secondary)" }}>
                        {t.added_at ? t.added_at.slice(0, 10) : "—"}
                      </td>
                      <td style={{ textAlign: "right" }}>
                        {t.spotify_url && (
                          <a
                            href={t.spotify_url}
                            target="_blank"
                            rel="noreferrer"
                            aria-label={`Open ${t.track_name} in Spotify`}
                            style={{ color: "var(--ink-muted)" }}
                            title="Open in Spotify"
                          >
                            <ExternalLink size={12} />
                          </a>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="loading-state" style={{ minHeight: 160 }}>
              No saved tracks returned (reconnect Spotify if you want to grant library read access).
            </div>
          )}
        </div>
      </div>
        </div>
      </div>
    </div>
  );
};
