import React, { useEffect, useState } from "react";
import { BookOpen, Calendar, Link2, Music2, RotateCcw, TrendingUp, X } from "lucide-react";
import { api } from "../api";
import { colorForGenre } from "../colors";
import type { EntityDetail, GlobalFilters } from "../types";
import { EntityInfoTab } from "./EntityInfoTab";
import { InteractiveEntityTimeline, useEntityTimelineSlice } from "./InteractiveEntityTimeline";
import {
  EMPTY_TIMELINE_SLICE_STATE,
  cloneSliceState,
  createInheritedSliceState,
  resetTimelineSlice,
  type TimelineSliceState,
} from "./timelineSliceState";

export interface SelectedEntity {
  type: "artist" | "track" | "album" | "genre";
  key: string;
  initialTimelineSlice?: TimelineSliceState;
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
  const [sliceState, setSliceState] = useState<TimelineSliceState>(EMPTY_TIMELINE_SLICE_STATE);

  useEffect(() => {
    if (!entity) {
      setSliceState(resetTimelineSlice());
      return;
    }
    setSliceState(
      entity.initialTimelineSlice
        ? cloneSliceState(entity.initialTimelineSlice)
        : resetTimelineSlice()
    );
  }, [entity, filters]);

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

  const {
    buckets,
    granularity,
    activeFilter,
    isSliceLoading,
    metrics,
  } = useEntityTimelineSlice({
    entityType: entity?.type ?? null,
    entityKey: entity?.key ?? null,
    filters,
    detail,
    sliceState,
    cacheEpoch,
  });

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

        {loading || !detail || !metrics ? (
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
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(3, 1fr)",
                gap: 8,
                opacity: isSliceLoading ? 0.65 : 1,
                transition: "opacity 140ms ease",
              }}
            >
              <div className="kpi-card" style={{ padding: 11 }}>
                <div className="kpi-label">Plays</div>
                <div className="kpi-value" style={{ fontSize: 19 }}>{metrics.plays.toLocaleString()}</div>
              </div>
              <div className="kpi-card" style={{ padding: 11 }}>
                <div className="kpi-label">Hours</div>
                <div className="kpi-value" style={{ fontSize: 19 }}>{metrics.hours}h</div>
              </div>
              <div className="kpi-card" style={{ padding: 11 }}>
                <div className="kpi-label">Skip Rate</div>
                <div className="kpi-value" style={{ fontSize: 19 }}>{Math.round(metrics.skip_rate * 100)}%</div>
              </div>
            </div>

            <div style={{ display: "flex", flexWrap: "wrap", gap: 6, fontSize: 11.5, color: "var(--text-secondary)" }}>
              {detail.first_played && detail.last_played && (
                <span className="pill" title="All-time listening span within current global filter">
                  <Calendar size={11} />
                  {detail.first_played} → {detail.last_played}
                </span>
              )}
              {metrics.peak_label && metrics.peak_plays > 0 && (
                <span className="pill pill-emerald">
                  Peak: {metrics.peak_label} ({metrics.peak_plays} {metrics.peak_plays === 1 ? "play" : "plays"})
                </span>
              )}
              {detail.release_year && <span className="pill">Released {detail.release_year}</span>}
              <span className="pill">Shuffle {Math.round(metrics.shuffle_rate * 100)}%</span>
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
              <div className="nav-section-label" style={{ padding: 0, marginBottom: 6 }}>Listening Timeline</div>
              {buckets.length > 0 ? (
                <InteractiveEntityTimeline
                  buckets={buckets}
                  granularity={granularity}
                  accent={accent}
                  gradientId="entityDrawerTimelineGrad"
                  sliceState={sliceState}
                  onChangeSliceState={setSliceState}
                  loading={isSliceLoading}
                  height={156}
                />
              ) : (
                <div style={{ fontSize: 12, color: "var(--text-muted)", padding: "8px 0" }}>
                  No timeline data in the active global filter.
                </div>
              )}
            </div>

            {entity.type === "track" && activeFilter && metrics.plays === 0 && (
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  padding: "8px 10px",
                  borderRadius: 8,
                  background: "rgba(255,255,255,0.03)",
                  border: "1px solid var(--border-subtle)",
                  fontSize: 12,
                  color: "var(--text-secondary)",
                }}
              >
                <span>No plays during {activeFilter.label}.</span>
                <button
                  type="button"
                  className="btn"
                  style={{ padding: "3px 8px", fontSize: 11, display: "inline-flex", alignItems: "center", gap: 4 }}
                  onClick={() => setSliceState(resetTimelineSlice())}
                >
                  <RotateCcw size={11} /> Reset
                </button>
              </div>
            )}

            {entity.type !== "track" && (metrics.top_children.length > 0 || activeFilter !== null) && (
              <div style={{ opacity: isSliceLoading ? 0.65 : 1, transition: "opacity 140ms ease" }}>
                <div
                  className="nav-section-label"
                  style={{ padding: 0, marginBottom: 8, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}
                >
                  <span>Top {metrics.children_type === "artist" ? "Artists" : "Tracks"}</span>
                  {activeFilter && (
                    <span style={{ fontSize: 10.5, color: "#1ed760", fontWeight: 600, textTransform: "none", letterSpacing: 0 }}>
                      {activeFilter.label}
                    </span>
                  )}
                </div>
                {metrics.top_children.length > 0 ? (
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    {metrics.top_children.slice(0, 8).map((c) => (
                      <div
                        key={c.key}
                        onClick={() =>
                          onInspect({
                            type: metrics.children_type,
                            key: c.key,
                            initialTimelineSlice: createInheritedSliceState(sliceState),
                          })
                        }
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
                ) : (
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                      padding: "8px 10px",
                      borderRadius: 8,
                      background: "rgba(255,255,255,0.03)",
                      border: "1px solid var(--border-subtle)",
                      fontSize: 12,
                      color: "var(--text-secondary)",
                    }}
                  >
                    <span>No plays during {activeFilter?.label}.</span>
                    <button
                      type="button"
                      className="btn"
                      style={{ padding: "3px 8px", fontSize: 11, display: "inline-flex", alignItems: "center", gap: 4 }}
                      onClick={() => setSliceState(resetTimelineSlice())}
                    >
                      <RotateCcw size={11} /> Reset
                    </button>
                  </div>
                )}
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
