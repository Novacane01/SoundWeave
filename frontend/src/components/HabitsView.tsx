import React, { useEffect, useMemo, useRef, useState } from "react";
import { Compass, Flame, Globe, SkipForward, Sparkles } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api } from "../api";
import type {
  Dataset,
  GlobalFilters,
  HabitsResponse,
  ScopeMode,
  SpotifyConnectionStatus,
} from "../types";
import type { SelectedEntity } from "./EntityDrawer";
import { LiveSpotifyHabits } from "./LiveSpotifyHabits";
import {
  EmptyLast12mCard,
  ScopeToggleBar,
  StaticFallbackBanner,
  useResolvedScope,
} from "./ScopeBar";
import { InfoTip } from "./Tooltip";

interface HabitsViewProps {
  filters: GlobalFilters;
  activeDataset: Dataset;
  spotifyStatus: SpotifyConnectionStatus | null;
  scopeMode: ScopeMode;
  onChangeScopeMode: (mode: ScopeMode) => void;
  useDatasetLatest12m: boolean;
  onChangeUseDatasetLatest12m: (v: boolean) => void;
  isActive: boolean;
  cacheEpoch: number;
  onInspect: (entity: SelectedEntity) => void;
  onGoToEnrichment: () => void;
}

const DAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export const HabitsView: React.FC<HabitsViewProps> = ({
  filters,
  activeDataset,
  spotifyStatus,
  scopeMode,
  onChangeScopeMode,
  useDatasetLatest12m,
  onChangeUseDatasetLatest12m,
  isActive,
  cacheEpoch,
  onInspect,
  onGoToEnrichment,
}) => {
  const [data, setData] = useState<HabitsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [hoveredCell, setHoveredCell] = useState<{ day: number; hour: number; plays: number; hours: number } | null>(
    null
  );
  const lastKeyRef = useRef<string>("");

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
    if (lastKeyRef.current === reqKey) return;

    let active = true;
    setLoading(true);
    api
      .getHabits(effectiveStaticFilters)
      .then((res) => {
        if (active) {
          setData(res);
          lastKeyRef.current = reqKey;
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [effectiveStaticFilters, isActive, showLiveSpotify, showEmptyLast12mFallback, cacheEpoch]);

  const heatmapLookup = useMemo(() => {
    const map = new Map<string, { plays: number; hours: number }>();
    let maxVal = 1;
    for (const c of data?.heatmap || []) {
      map.set(`${c.day}-${c.hour}`, { plays: c.plays, hours: c.hours });
      if (c.hours > maxVal) maxVal = c.hours;
    }
    return { map, maxVal };
  }, [data]);

  const modeSwitcherBar = (
    <ScopeToggleBar
      scopeMode={scopeMode}
      onChangeScopeMode={onChangeScopeMode}
      activeDataset={activeDataset}
      filters={filters}
      spotifyStatus={spotifyStatus}
      resolved={resolved}
      liveCaption="Live listening habits & momentum"
    />
  );

  if (showLiveSpotify) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        {modeSwitcherBar}
        <LiveSpotifyHabits
          datasetId={filters.datasetId}
          cacheEpoch={cacheEpoch}
          onInspect={onInspect}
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
          featureName="Listening Habits, Circadian Rhythm, and Discovery Momentum"
          onGoToConnect={onGoToEnrichment}
          onUseDatasetLatest12m={() => onChangeUseDatasetLatest12m(true)}
        />
      </div>
    );
  }

  if (loading && !data) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        {modeSwitcherBar}
        <div className="loading-state">Computing listening habits &amp; behavioral patterns...</div>
      </div>
    );
  }

  if (!data) return null;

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

      {/* Hour x Day Heatmap */}
      <div className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">
              <Flame size={16} color="#1ed760" /> Circadian Listening Rhythm (UTC Hour × Day of Week)
            </h3>
            <p className="card-sub">
              {hoveredCell
                ? `${DAY_LABELS[hoveredCell.day]} at ${String(hoveredCell.hour).padStart(2, "0")}:00 — ${hoveredCell.plays.toLocaleString()} plays (${hoveredCell.hours} hrs)`
                : "Hover any cell to inspect exact listening volume by hour and weekday"}
            </p>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 12, fontSize: 12, color: "var(--text-secondary)" }}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
              Sessions: <strong className="mono">{data.sessions.total_sessions.toLocaleString()}</strong>
              <InfoTip content="Consecutive streams separated by 30 minutes or less are grouped into a single continuous listening session." />
            </span>
            <span>
              Avg: <strong className="mono">{data.sessions.avg_minutes}m</strong>
            </span>
            <span>
              Longest: <strong className="mono">{Math.round(data.sessions.longest_minutes)}m</strong>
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
                  const intensity = cell.hours / heatmapLookup.maxVal;
                  const bg =
                    cell.plays === 0
                      ? "rgba(255,255,255,0.035)"
                      : `rgba(30, 215, 96, ${(0.12 + intensity * 0.88).toFixed(2)})`;
                  return (
                    <div
                      key={h}
                      onMouseEnter={() => setHoveredCell({ day: dIdx, hour: h, plays: cell.plays, hours: cell.hours })}
                      onMouseLeave={() => setHoveredCell(null)}
                      style={{
                        height: 24,
                        borderRadius: 4,
                        background: bg,
                        border:
                          hoveredCell?.day === dIdx && hoveredCell?.hour === h
                            ? "1px solid #fff"
                            : "1px solid rgba(255,255,255,0.03)",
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

      {/* Discovery & Shuffle Behavior */}
      <div className="grid-2">
        <div className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">
                <Compass size={16} color="#38bdf8" /> Artist Discovery vs. Returning Favorites
              </h3>
              <p className="card-sub">First-time artists discovered each year vs. returning artists</p>
            </div>
          </div>
          <div style={{ height: 240, width: "100%" }}>
            <ResponsiveContainer>
              <BarChart data={data.discovery}>
                <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} />
                <XAxis dataKey="year" tick={{ fill: "#94a3b8", fontSize: 11 }} />
                <YAxis tick={{ fill: "#64748b", fontSize: 11 }} width={38} />
                <Tooltip
                  contentStyle={{
                    background: "#0f1520",
                    border: "1px solid rgba(255,255,255,0.14)",
                    borderRadius: 10,
                    fontSize: 12,
                  }}
                />
                <Legend wrapperStyle={{ fontSize: 11.5 }} />
                <Bar dataKey="new_artists" name="New Artists" stackId="a" fill="#1ed760" radius={[0, 0, 0, 0]} />
                <Bar dataKey="returning_artists" name="Returning" stackId="a" fill="#38bdf8" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">Shuffle vs. Intentional Listening</h3>
              <p className="card-sub">Yearly breakdown of shuffled plays vs. deliberate selections</p>
            </div>
          </div>
          <div style={{ height: 240, width: "100%" }}>
            <ResponsiveContainer>
              <BarChart data={data.shuffle_by_year}>
                <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} />
                <XAxis dataKey="year" tick={{ fill: "#94a3b8", fontSize: 11 }} />
                <YAxis tick={{ fill: "#64748b", fontSize: 11 }} width={42} />
                <Tooltip
                  contentStyle={{
                    background: "#0f1520",
                    border: "1px solid rgba(255,255,255,0.14)",
                    borderRadius: 10,
                    fontSize: 12,
                  }}
                />
                <Legend wrapperStyle={{ fontSize: 11.5 }} />
                <Bar dataKey="intentional_plays" name="Intentional" stackId="b" fill="#a855f7" />
                <Bar dataKey="shuffle_plays" name="Shuffle" stackId="b" fill="#f59e0b" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Session Length & Top Binge Days */}
      <div className="grid-2">
        <div className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">Listening Session Duration Distribution</h3>
              <p className="card-sub">Continuous listening sessions split by 30-minute gaps</p>
            </div>
          </div>
          <div style={{ height: 210, width: "100%" }}>
            <ResponsiveContainer>
              <BarChart data={data.sessions.histogram}>
                <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} />
                <XAxis dataKey="bucket" tick={{ fill: "#94a3b8", fontSize: 11 }} />
                <YAxis tick={{ fill: "#64748b", fontSize: 11 }} width={42} />
                <Tooltip
                  contentStyle={{
                    background: "#0f1520",
                    border: "1px solid rgba(255,255,255,0.14)",
                    borderRadius: 10,
                    fontSize: 12,
                  }}
                />
                <Bar dataKey="sessions" fill="#38bdf8" radius={[5, 5, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">Top Binge Listening Days</h3>
              <p className="card-sub">Your highest single-day hours listened</p>
            </div>
          </div>
          <table className="data-table">
            <thead>
              <tr>
                <th>Date</th>
                <th style={{ textAlign: "right" }}>Hours</th>
                <th style={{ textAlign: "right" }}>Plays</th>
                <th style={{ textAlign: "right" }}>Artists</th>
              </tr>
            </thead>
            <tbody>
              {data.binge_days.slice(0, 7).map((d) => (
                <tr key={d.day}>
                  <td className="mono">{d.day}</td>
                  <td className="mono" style={{ textAlign: "right", color: "var(--accent-emerald)", fontWeight: 600 }}>
                    {d.hours}h
                  </td>
                  <td className="mono" style={{ textAlign: "right" }}>{d.plays}</td>
                  <td className="mono" style={{ textAlign: "right", color: "var(--text-secondary)" }}>
                    {d.unique_artists}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Skip Leaderboards */}
      <div className="grid-2">
        <div className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">
                <Sparkles size={15} color="#1ed760" /> Zero-Skip Gems
              </h3>
              <p className="card-sub">Most-played tracks with ≤ 8% skip rate (min 15 attempts)</p>
            </div>
          </div>
          <table className="data-table">
            <thead>
              <tr>
                <th>Track</th>
                <th style={{ textAlign: "right" }}>Plays</th>
                <th style={{ textAlign: "right" }}>Skip %</th>
              </tr>
            </thead>
            <tbody>
              {data.skip_analysis.zero_skip_gems.slice(0, 10).map((t) => (
                <tr key={t.key} className="clickable" onClick={() => onInspect({ type: "track", key: t.key })}>
                  <td>
                    <div style={{ fontWeight: 500 }}>{t.track_name}</div>
                    <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>{t.artist_name}</div>
                  </td>
                  <td className="mono" style={{ textAlign: "right" }}>{t.attempts}</td>
                  <td className="mono" style={{ textAlign: "right", color: "var(--accent-emerald)" }}>
                    {(t.skip_rate * 100).toFixed(1)}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">
                <SkipForward size={15} color="#fb7185" /> Most Skipped Tracks
              </h3>
              <p className="card-sub">Highest skip rate among tracks with ≥ 12 attempts</p>
            </div>
          </div>
          <table className="data-table">
            <thead>
              <tr>
                <th>Track</th>
                <th style={{ textAlign: "right" }}>Skips / Total</th>
                <th style={{ textAlign: "right" }}>Skip %</th>
              </tr>
            </thead>
            <tbody>
              {data.skip_analysis.most_skipped.slice(0, 10).map((t) => (
                <tr key={t.key} className="clickable" onClick={() => onInspect({ type: "track", key: t.key })}>
                  <td>
                    <div style={{ fontWeight: 500 }}>{t.track_name}</div>
                    <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>{t.artist_name}</div>
                  </td>
                  <td className="mono" style={{ textAlign: "right", color: "var(--text-secondary)" }}>
                    {t.skips} / {t.attempts}
                  </td>
                  <td className="mono" style={{ textAlign: "right", color: "var(--accent-rose)" }}>
                    {Math.round(t.skip_rate * 100)}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Forgotten Favorites + Platforms/Countries */}
      <div className="grid-2">
        <div className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">Forgotten Favorites</h3>
              <p className="card-sub">Heavy past favorites (≥ 15 plays) unplayed in the final 12 months</p>
            </div>
          </div>
          <table className="data-table">
            <thead>
              <tr>
                <th>Track</th>
                <th style={{ textAlign: "right" }}>Plays</th>
                <th style={{ textAlign: "right" }}>Last Played</th>
              </tr>
            </thead>
            <tbody>
              {data.forgotten_favorites.slice(0, 10).map((t) => (
                <tr key={t.key} className="clickable" onClick={() => onInspect({ type: "track", key: t.key })}>
                  <td>
                    <div style={{ fontWeight: 500 }}>{t.track_name}</div>
                    <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>{t.artist_name}</div>
                  </td>
                  <td className="mono" style={{ textAlign: "right" }}>{t.plays}</td>
                  <td className="mono" style={{ textAlign: "right", color: "var(--accent-amber)", fontSize: 11.5 }}>
                    {t.last_played}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">
                <Globe size={15} color="#38bdf8" /> Platforms & Travel History
              </h3>
              <p className="card-sub">Devices and countries recorded in your stream metadata</p>
            </div>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 14 }}>
            {data.platforms.map((p) => (
              <span key={p.platform} className="pill">
                {p.platform}: <strong className="mono" style={{ color: "var(--text-primary)" }}>{p.hours}h</strong>
              </span>
            ))}
          </div>
          <table className="data-table">
            <thead>
              <tr>
                <th>Country</th>
                <th style={{ textAlign: "right" }}>Hours</th>
                <th style={{ textAlign: "right" }}>Plays</th>
                <th style={{ textAlign: "right" }}>Window</th>
              </tr>
            </thead>
            <tbody>
              {data.countries.slice(0, 8).map((c) => (
                <tr key={c.country}>
                  <td style={{ fontWeight: 600 }}>{c.country}</td>
                  <td className="mono" style={{ textAlign: "right", color: "var(--accent-emerald)" }}>{c.hours}h</td>
                  <td className="mono" style={{ textAlign: "right" }}>{c.plays.toLocaleString()}</td>
                  <td className="mono" style={{ textAlign: "right", color: "var(--text-muted)", fontSize: 11 }}>
                    {c.first_seen.slice(0, 4)}–{c.last_seen.slice(0, 4)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
