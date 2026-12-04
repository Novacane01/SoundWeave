import React, { useEffect, useState } from "react";
import { BookOpen, Calendar, Link2, Music2, TrendingUp, X } from "lucide-react";
import {
  Area,
  AreaChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api } from "../api";
import { colorForGenre } from "../colors";
import type { EntityDetail, GlobalFilters } from "../types";
import { EntityInfoTab } from "./EntityInfoTab";

export interface SelectedEntity {
  type: "artist" | "track" | "album" | "genre";
  key: string;
}

interface EntityDrawerProps {
  entity: SelectedEntity | null;
  filters: GlobalFilters;
  cacheEpoch: number;
  onClose: () => void;
  onInspect: (next: SelectedEntity) => void;
}

export const EntityDrawer: React.FC<EntityDrawerProps> = ({
  entity,
  filters,
  cacheEpoch,
  onClose,
  onInspect,
}) => {
  const [detail, setDetail] = useState<EntityDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<"timeline" | "info">("timeline");

  useEffect(() => {
    if (!entity) return;
    let active = true;
    setLoading(true);
    api
      .getEntityDetail(filters, entity.type, entity.key)
      .then((res) => {
        if (active) setDetail(res);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [entity, filters, cacheEpoch]);

  if (!entity) return null;

  const accent = detail ? colorForGenre(detail.primary_genre) : "#1ed760";
  const infoLabel =
    entity.type === "genre"
      ? "Genre Info"
      : entity.type === "track"
      ? "Track Info"
      : entity.type === "album"
      ? "Album Info"
      : "Artist Info";

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <div className="drawer-panel" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0 }}>
            {detail?.image_url ? (
              <img src={detail.image_url} alt={detail.title} style={{ width: 54, height: 54, borderRadius: 10, objectFit: "cover" }} />
            ) : (
              <div className="thumb-placeholder" style={{ width: 54, height: 54, borderRadius: 10, fontSize: 18 }}>
                <Music2 size={22} color={accent} />
              </div>
            )}
            <div style={{ minWidth: 0 }}>
              <span className="pill" style={{ textTransform: "uppercase", fontSize: 10, marginBottom: 4 }}>
                {entity.type}
              </span>
              <h2 style={{ margin: "2px 0 0", fontSize: 19, fontFamily: "var(--font-display)", overflow: "hidden", textOverflow: "ellipsis" }}>
                {detail?.title ?? "Loading..."}
              </h2>
              {detail?.subtitle && (
                <div style={{ fontSize: 12.5, color: "var(--text-secondary)", marginTop: 2 }}>{detail.subtitle}</div>
              )}
            </div>
          </div>
          <button className="btn" onClick={onClose} style={{ padding: 6 }}>
            <X size={16} />
          </button>
        </div>

        <div className="seg-control" style={{ width: "100%", display: "grid", gridTemplateColumns: "1fr 1fr" }}>
          <button
            className={`seg-btn ${activeTab === "timeline" ? "active" : ""}`}
            onClick={() => setActiveTab("timeline")}
            style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 6 }}
          >
            <TrendingUp size={13} /> Timeline
          </button>
          <button
            className={`seg-btn ${activeTab === "info" ? "active" : ""}`}
            onClick={() => setActiveTab("info")}
            style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 6 }}
          >
            <BookOpen size={13} /> {infoLabel}
          </button>
        </div>

        {loading || !detail ? (
          <div className="loading-state">Loading entity telemetry...</div>
        ) : activeTab === "info" ? (
          <EntityInfoTab
            entityType={entity.type}
            entityKey={entity.key}
            title={detail.title}
            subtitle={detail.subtitle}
            primaryGenre={detail.primary_genre}
            genres={detail.raw_genres}
            plays={detail.plays}
            hours={detail.hours}
            neighborLabels={detail.neighbors.map((nb) => nb.name)}
            detail={detail}
            layout="vertical"
            onClickGenre={(g) => onInspect({ type: "genre", key: g })}
          />
        ) : (
          <>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8 }}>
              <div className="kpi-card" style={{ padding: 11 }}>
                <div className="kpi-label">Plays</div>
                <div className="kpi-value" style={{ fontSize: 19 }}>{detail.plays.toLocaleString()}</div>
              </div>
              <div className="kpi-card" style={{ padding: 11 }}>
                <div className="kpi-label">Hours</div>
                <div className="kpi-value" style={{ fontSize: 19 }}>{detail.hours}h</div>
              </div>
              <div className="kpi-card" style={{ padding: 11 }}>
                <div className="kpi-label">Skip Rate</div>
                <div className="kpi-value" style={{ fontSize: 19 }}>{Math.round(detail.skip_rate * 100)}%</div>
              </div>
            </div>

            <div style={{ display: "flex", flexWrap: "wrap", gap: 6, fontSize: 11.5, color: "var(--text-secondary)" }}>
              <span className="pill">
                <Calendar size={11} />
                {detail.first_played} → {detail.last_played}
              </span>
              {detail.peak_month && (
                <span className="pill pill-emerald">
                  Peak: {detail.peak_month} ({detail.peak_month_plays} plays)
                </span>
              )}
              {detail.release_year && <span className="pill">Released {detail.release_year}</span>}
              <span className="pill">Shuffle {Math.round(detail.shuffle_rate * 100)}%</span>
            </div>

            {(detail.broad_genres.length > 0 || detail.raw_genres.length > 0) && (
              <div>
                <div className="nav-section-label" style={{ padding: 0, marginBottom: 6 }}>Genres & Tags</div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {detail.broad_genres.map((g) => (
                    <button
                      key={g}
                      className="pill"
                      style={{
                        cursor: "pointer",
                        borderColor: colorForGenre(g),
                        color: colorForGenre(g),
                        background: "rgba(255,255,255,0.03)",
                      }}
                      onClick={() => onInspect({ type: "genre", key: g })}
                    >
                      {g}
                    </button>
                  ))}
                  {detail.raw_genres.slice(0, 6).map((tag) => (
                    <span key={tag} className="pill">
                      {tag}
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div>
              <div className="nav-section-label" style={{ padding: 0, marginBottom: 8 }}>Listening Timeline</div>
              <div style={{ height: 150, width: "100%" }}>
                <ResponsiveContainer>
                  <AreaChart data={detail.timeline}>
                    <defs>
                      <linearGradient id="entityGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor={accent} stopOpacity={0.55} />
                        <stop offset="95%" stopColor={accent} stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <XAxis dataKey="year_month" tick={{ fill: "#64748b", fontSize: 10 }} minTickGap={24} />
                    <YAxis tick={{ fill: "#64748b", fontSize: 10 }} width={30} />
                    <Tooltip
                      contentStyle={{
                        background: "#0f1520",
                        border: "1px solid rgba(255,255,255,0.12)",
                        borderRadius: 8,
                        fontSize: 12,
                      }}
                    />
                    <Area type="monotone" dataKey="plays" stroke={accent} fill="url(#entityGrad)" strokeWidth={2} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>

            {detail.top_children.length > 0 && (
              <div>
                <div className="nav-section-label" style={{ padding: 0, marginBottom: 8 }}>
                  Top {detail.children_type === "artist" ? "Artists" : "Tracks"}
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  {detail.top_children.slice(0, 8).map((c) => (
                    <div
                      key={c.key}
                      onClick={() => onInspect({ type: detail.children_type, key: c.key })}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        padding: "7px 10px",
                        borderRadius: 8,
                        background: "rgba(255,255,255,0.03)",
                        cursor: "pointer",
                        fontSize: 12.5,
                      }}
                    >
                      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c.name}</span>
                      <span className="mono" style={{ color: "var(--text-secondary)", marginLeft: 10 }}>
                        {c.plays} · {c.hours}h
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {detail.neighbors.length > 0 && (
              <div>
                <div className="nav-section-label" style={{ padding: 0, marginBottom: 8, display: "flex", alignItems: "center", gap: 5 }}>
                  <Link2 size={12} /> Frequently Played Together (Same Session)
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  {detail.neighbors.map((nb) => (
                    <div
                      key={nb.key}
                      onClick={() => onInspect({ type: entity.type === "track" ? "track" : "artist", key: nb.key })}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        padding: "7px 10px",
                        borderRadius: 8,
                        background: "rgba(30,215,96,0.05)",
                        border: "1px solid rgba(30,215,96,0.12)",
                        cursor: "pointer",
                        fontSize: 12.5,
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{nb.name}</div>
                        {entity.type === "track" && nb.subtitle && (
                          <div style={{ fontSize: 11, color: "var(--text-muted)" }}>{nb.subtitle}</div>
                        )}
                      </div>
                      <span className="mono pill">{nb.weight} links</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};
