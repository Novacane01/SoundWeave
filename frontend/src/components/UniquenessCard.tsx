import React from "react";
import { Compass, Flame, Gem, Sparkles } from "lucide-react";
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
import {
  CHART_AXIS_TICK,
  CHART_BAR_CURSOR,
  CHART_GRID_STROKE,
  CHART_TOOLTIP_ITEM_STYLE,
  CHART_TOOLTIP_LABEL_STYLE,
  CHART_TOOLTIP_STYLE,
  colorForGenre,
} from "../colors";
import type { UniquenessProfile } from "../types";
import type { SelectedEntity } from "./EntityDrawer";
import { InfoTip } from "./Tooltip";

interface UniquenessCardProps {
  profile: UniquenessProfile | undefined;
  mode: "static" | "live";
  popularitySource?: string | null;
  onInspect: (entity: SelectedEntity) => void;
  onGoToEnrichment: () => void;
}

const BUCKET_COLORS = ["#b48cf2", "#5da9e9", "#34c77b", "#e5a93b", "#eb6b7f"];

export const UniquenessCard: React.FC<UniquenessCardProps> = ({
  profile,
  mode,
  popularitySource,
  onInspect,
  onGoToEnrichment,
}) => {
  const hasScore = profile && profile.uniqueness_score !== null;

  if (!hasScore) {
    return (
      <div className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">
              <Compass size={16} color="var(--accent-cyan)" /> Taste Uniqueness &amp; Obscurity Index
            </h3>
            <p className="card-sub">
              Combines global artist obscurity (75%) + broad genre diversity (25%) using on-the-fly Deezer global fan counts (in-memory only)
            </p>
          </div>
          <span className="pill">Not Scored Yet</span>
        </div>

        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 14,
            padding: "14px 16px",
            borderRadius: 10,
            background: "rgba(95, 168, 211, 0.06)",
            border: "1px solid rgba(95, 168, 211, 0.22)",
          }}
        >
          <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-secondary)", maxWidth: 640, lineHeight: 1.5 }}>
            Run <strong>Open Metadata Enrichment</strong> in Datasets &amp; Spotify to score any artists missing from the catalog.
          </div>
          <button className="btn btn-primary" onClick={onGoToEnrichment}>
            <Sparkles size={14} /> Score Popularity Now
          </button>
        </div>
      </div>
    );
  }

  const score = profile.uniqueness_score!;
  const coveragePct = Math.round(profile.coverage_ratio * 100);
  const sourceLabel =
    popularitySource === "spotify"
      ? "Spotify Popularity"
      : popularitySource === "listenbrainz"
        ? "ListenBrainz Global Listener Index (CC0 offline fallback)"
        : "Deezer Global Fan Index (on-the-fly, 1–100 log scale)";

  return (
    <div className="card">
      <div className="card-header">
        <div>
          <h3 className="card-title">
            <Compass size={16} color="var(--accent-cyan)" /> Taste Uniqueness &amp; Obscurity Profile
            <InfoTip content="Uniqueness = 75% Obscurity (100 minus listening-weighted global popularity) + 25% Genre Diversity (Shannon entropy across broad genres). Popularity is log-calibrated 1–100 from global fan counts." />
          </h3>
          <p className="card-sub">
            {mode === "live"
              ? "Rank-weighted across your Spotify Top 50 artists"
              : "Listening-hour weighted across your active date & filter window"}{" "}
            · Source: {sourceLabel}
          </p>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <span className="pill pill-emerald" style={{ fontWeight: 600 }}>
            {profile.uniqueness_label}
          </span>
          <span className="pill mono" style={{ fontSize: 11 }}>
            {coveragePct}% {mode === "live" ? "weight" : "hours"} scored ({profile.scored_artists} artists)
          </span>
        </div>
      </div>

      {/* Top Row: Score Summary + Popularity Spectrum Chart */}
      <div className="grid-2" style={{ alignItems: "center", marginBottom: 16 }}>
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 12,
            padding: "16px 18px",
            borderRadius: 12,
            background: "rgba(255,255,255,0.025)",
            border: "1px solid var(--border-subtle)",
          }}
        >
          <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12 }}>
            <div>
              <div style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: "0.08em", color: "var(--text-muted)" }}>
                Uniqueness Score
              </div>
              <div style={{ display: "flex", alignItems: "baseline", gap: 6, marginTop: 2 }}>
                <span
                  className="mono"
                  style={{
                    fontSize: 38,
                    fontWeight: 700,
                    letterSpacing: "-0.04em",
                    color: score >= 60 ? "var(--accent)" : score >= 40 ? "var(--accent-cyan)" : "var(--accent-amber)",
                  }}
                >
                  {score}
                </span>
                <span className="mono" style={{ fontSize: 14, color: "var(--text-muted)" }}>
                  / 100
                </span>
              </div>
            </div>

            <div style={{ textAlign: "right" }}>
              <div style={{ fontSize: 13.5, fontWeight: 600, color: "var(--text-primary)" }}>
                {profile.uniqueness_label}
              </div>
              <div style={{ fontSize: 11.5, color: "var(--text-muted)", marginTop: 2 }}>
                Avg global popularity: <span className="mono">{profile.avg_popularity}/100</span>
              </div>
            </div>
          </div>

          {/* Component bars */}
          <div style={{ display: "flex", flexDirection: "column", gap: 9 }}>
            <div>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11.5, marginBottom: 4 }}>
                <span style={{ color: "var(--text-secondary)" }}>Artist Obscurity (75% weight)</span>
                <span className="mono" style={{ color: "#a855f7", fontWeight: 600 }}>
                  {profile.obscurity_score ?? "—"}/100
                </span>
              </div>
              <div className="progress-track" style={{ height: 6 }}>
                <div
                  style={{
                    width: `${profile.obscurity_score ?? 0}%`,
                    height: "100%",
                    borderRadius: 99,
                    background: "var(--accent-violet)",
                  }}
                />
              </div>
            </div>

            <div>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11.5, marginBottom: 4 }}>
                <span style={{ color: "var(--text-secondary)" }}>Genre Diversity Entropy (25% weight)</span>
                <span className="mono" style={{ color: "var(--accent)", fontWeight: 600 }}>
                  {profile.genre_diversity_score !== null ? `${profile.genre_diversity_score}/100` : "Tag genres"}
                </span>
              </div>
              <div className="progress-track" style={{ height: 6 }}>
                <div
                  style={{
                    width: `${profile.genre_diversity_score ?? 0}%`,
                    height: "100%",
                    borderRadius: 99,
                    background: "var(--accent)",
                  }}
                />
              </div>
            </div>
          </div>
        </div>

        <div>
          <div style={{ fontSize: 12, color: "var(--text-secondary)", marginBottom: 6, fontWeight: 500 }}>
            Listening Share by Popularity Tier
          </div>
          <div style={{ height: 185, width: "100%" }}>
            <ResponsiveContainer>
              <BarChart data={profile.buckets} margin={{ left: -10, right: 8, top: 6 }}>
                <CartesianGrid stroke={CHART_GRID_STROKE} vertical={false} />
                <XAxis dataKey="bucket" tick={CHART_AXIS_TICK} />
                <YAxis unit="%" tick={CHART_AXIS_TICK} width={40} />
                <Tooltip
                  cursor={CHART_BAR_CURSOR}
                  contentStyle={CHART_TOOLTIP_STYLE}
                  itemStyle={CHART_TOOLTIP_ITEM_STYLE}
                  labelStyle={CHART_TOOLTIP_LABEL_STYLE}
                  formatter={(value: number, _name: string, props: { payload?: { artists?: number } }) => [
                    `${value}% share (${props?.payload?.artists ?? 0} artists)`,
                    "Listening Share",
                  ]}
                />
                <Bar dataKey="share" radius={[6, 6, 0, 0]}>
                  {profile.buckets.map((entry, idx) => (
                    <Cell key={entry.bucket} fill={BUCKET_COLORS[idx % BUCKET_COLORS.length]} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Bottom Row: Hidden Gems vs Mainstream Staples */}
      <div className="grid-2">
        <div
          style={{
            padding: "12px 14px",
            borderRadius: 12,
            background: "rgba(168, 85, 247, 0.05)",
            border: "1px solid rgba(168, 85, 247, 0.2)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
            <span style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 600, fontSize: 13 }}>
              <Gem size={14} color="#a855f7" /> Hidden Gems
            </span>
            <span style={{ fontSize: 11, color: "var(--text-muted)" }}>Most obscure among your top artists</span>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {profile.hidden_gems.slice(0, 5).map((a) => {
              const canInspect = Boolean(a.artist_key && (mode === "static" || a.plays));
              return (
              <button
                key={a.artist_key || a.name}
                type="button"
                disabled={!canInspect}
                onClick={() => canInspect && onInspect({ type: "artist", key: a.artist_key! })}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 10,
                  width: "100%",
                  border: 0,
                  padding: "6px 8px",
                  borderRadius: 8,
                  background: "rgba(245, 241, 234, 0.025)",
                  color: "inherit",
                  textAlign: "start",
                  cursor: canInspect ? "pointer" : "default",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                  {a.image_url ? (
                    <img src={a.image_url} alt="" aria-hidden="true" className="thumb" style={{ width: 28, height: 28, borderRadius: "50%" }} />
                  ) : (
                    <div className="thumb-placeholder" aria-hidden="true" style={{ width: 28, height: 28, borderRadius: "50%", fontSize: 11 }}>
                      {a.name.slice(0, 1).toUpperCase()}
                    </div>
                  )}
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 12.5, fontWeight: 500, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                      {a.name}
                    </div>
                    <div style={{ fontSize: 10.5, color: colorForGenre(a.primary_genre) }}>
                      {a.primary_genre}
                      {a.rank ? ` · #${a.rank}` : a.plays ? ` · ${a.plays.toLocaleString()} plays` : ""}
                    </div>
                  </div>
                </div>
                <span className="pill mono" style={{ fontSize: 10.5, color: "#c28fe8", borderColor: "rgba(181,126,220,0.35)" }}>
                  pop {a.popularity}
                </span>
              </button>
              );
            })}
          </div>
        </div>

        <div
          style={{
            padding: "12px 14px",
            borderRadius: 12,
            background: "rgba(245, 158, 11, 0.05)",
            border: "1px solid rgba(245, 158, 11, 0.2)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
            <span style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 600, fontSize: 13 }}>
              <Flame size={14} color="#f59e0b" /> Mainstream Staples
            </span>
            <span style={{ fontSize: 11, color: "var(--text-muted)" }}>Highest global reach among your top artists</span>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {profile.mainstream_staples.slice(0, 5).map((a) => {
              const canInspect = Boolean(a.artist_key && (mode === "static" || a.plays));
              return (
              <button
                key={a.artist_key || a.name}
                type="button"
                disabled={!canInspect}
                onClick={() => canInspect && onInspect({ type: "artist", key: a.artist_key! })}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 10,
                  width: "100%",
                  border: 0,
                  padding: "6px 8px",
                  borderRadius: 8,
                  background: "rgba(245, 241, 234, 0.025)",
                  color: "inherit",
                  textAlign: "start",
                  cursor: canInspect ? "pointer" : "default",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                  {a.image_url ? (
                    <img src={a.image_url} alt="" aria-hidden="true" className="thumb" style={{ width: 28, height: 28, borderRadius: "50%" }} />
                  ) : (
                    <div className="thumb-placeholder" aria-hidden="true" style={{ width: 28, height: 28, borderRadius: "50%", fontSize: 11 }}>
                      {a.name.slice(0, 1).toUpperCase()}
                    </div>
                  )}
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 12.5, fontWeight: 500, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                      {a.name}
                    </div>
                    <div style={{ fontSize: 10.5, color: colorForGenre(a.primary_genre) }}>
                      {a.primary_genre}
                      {a.rank ? ` · #${a.rank}` : a.plays ? ` · ${a.plays.toLocaleString()} plays` : ""}
                    </div>
                  </div>
                </div>
                <span className="pill mono" style={{ fontSize: 10.5, color: "#e0a448", borderColor: "rgba(224,164,72,0.35)" }}>
                  pop {a.popularity}
                </span>
              </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
