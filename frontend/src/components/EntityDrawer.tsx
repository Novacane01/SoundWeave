import React, { useCallback, useEffect, useRef, useState } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { BookOpen, Calendar, ExternalLink, Link2, Music2, RefreshCw, RotateCcw, TrendingUp, X } from "lucide-react";
import { api } from "../api";
import { ArtworkImg } from "./ArtworkImg";
import { colorForGenre } from "../colors";
import type { EntityDetail, GlobalFilters } from "../types";
import type { LiveEntityFallback } from "./commandPaletteModel";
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
  liveOnly?: boolean;
  liveFallback?: LiveEntityFallback;
}

interface EntityDrawerProps {
  entity: SelectedEntity | null;
  filters: GlobalFilters | null;
  cacheEpoch: number;
  onClose: () => void;
  onInspect: (next: SelectedEntity) => void;
}

const pluralRules = new Intl.PluralRules("en-US");
function formatCount(n: number, singular: string, plural: string): string {
  return `${n.toLocaleString()} ${pluralRules.select(n) === "one" ? singular : plural}`;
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
  const [error, setError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const [activeTab, setActiveTab] = useState<"timeline" | "info">("timeline");
  const [sliceState, setSliceState] = useState<TimelineSliceState>(EMPTY_TIMELINE_SLICE_STATE);
  const prevFiltersRef = useRef<GlobalFilters | null>(filters);

  useEffect(() => {
    if (!entity) {
      setSliceState(resetTimelineSlice());
      setError(null);
      return;
    }
    setActiveTab(entity.liveOnly || !filters ? "info" : "timeline");
    setSliceState(
      entity.initialTimelineSlice
        ? cloneSliceState(entity.initialTimelineSlice)
        : resetTimelineSlice()
    );
  }, [entity]);

  useEffect(() => {
    if (prevFiltersRef.current !== filters) {
      prevFiltersRef.current = filters;
      setSliceState(resetTimelineSlice());
    }
  }, [filters]);

  const loadDetail = useCallback(() => {
    setRetryNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!entity) {
      setDetail(null);
      setLoading(false);
      return;
    }
    if (entity.liveOnly || !filters) {
      const fb = entity.liveFallback;
      setDetail({
        entity_type: entity.type,
        key: entity.key,
        title: fb?.title ?? entity.key,
        subtitle: fb?.subtitle ?? "Live Spotify",
        image_url: fb?.imageUrl ?? null,
        release_year: null,
        popularity: null,
        primary_genre: fb?.primaryGenre ?? "Unclassified",
        broad_genres:
          fb?.broadGenres && fb.broadGenres.length > 0
            ? fb.broadGenres
            : fb?.primaryGenre && fb.primaryGenre !== "Unclassified"
            ? [fb.primaryGenre]
            : [],
        raw_genres: fb?.rawGenres ?? [],
        plays: 0,
        hours: 0,
        first_played: null,
        last_played: null,
        peak_month: null,
        peak_label: null,
        peak_month_plays: 0,
        skip_rate: 0,
        shuffle_rate: 0,
        timeline_granularity: "month",
        timeline: [],
        children_type: "track",
        top_children: [],
        neighbors: [],
      });
      setLoading(false);
      setError(null);
      return;
    }
    let active = true;
    setDetail(null);
    setLoading(true);
    setError(null);
    api
      .getEntityDetail(filters, entity.type, entity.key)
      .then((res) => {
        if (active) setDetail(res);
      })
      .catch((err: unknown) => {
        if (active) {
          setError(err instanceof Error ? err.message : "Unable to load entity details.");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [entity, filters, cacheEpoch, retryNonce]);

  const {
    buckets,
    granularity,
    activeFilter,
    isSliceLoading,
    metrics,
  } = useEntityTimelineSlice({
    entityType: entity && !entity.liveOnly && filters ? entity.type : null,
    entityKey: entity && !entity.liveOnly && filters ? entity.key : null,
    filters: filters ?? {
      datasetId: 0,
      startDate: "",
      endDate: "",
      minSeconds: 30,
      includeSkipped: false,
      shuffleMode: "all",
      mediaTypes: ["music"],
      broadGenre: "",
    },
    detail,
    sliceState,
    cacheEpoch,
  });

  const accent = detail ? colorForGenre(detail.primary_genre) : "#34c77b";
  const infoLabel =
    entity?.type === "genre"
      ? "Genre Info"
      : entity?.type === "track"
      ? "Track Info"
      : entity?.type === "album"
      ? "Album Info"
      : "Artist Info";

  return (
    <Dialog.Root
      open={Boolean(entity)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="drawer-backdrop" />
        <Dialog.Popup className="drawer-panel">
          {entity && (
            <>
              <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0 }}>
                  <ArtworkImg
                    src={detail?.image_url}
                    alt={detail?.title ?? ""}
                    fallbackNode={<Music2 size={22} color={accent} aria-hidden="true" />}
                    className="thumb"
                    style={{ width: 54, height: 54, borderRadius: 10 }}
                    ariaHidden={false}
                  />
                  <div style={{ minWidth: 0 }}>
                    <Dialog.Title
                      className="editorial-title"
                      style={{
                        margin: 0,
                        fontSize: "1.35rem",
                        fontWeight: 600,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      }}
                    >
                      {detail?.title ?? "Loading…"}
                    </Dialog.Title>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 3, flexWrap: "wrap" }}>
                      <span className="pill" style={{ textTransform: "capitalize", fontSize: "0.7rem", padding: "2px 8px" }}>
                        {entity.type}
                      </span>
                      {entity.liveOnly && (
                        <span className="pill pill-emerald" style={{ fontSize: "0.68rem", padding: "2px 8px" }}>
                          Live only
                        </span>
                      )}
                      {detail?.subtitle && (
                        <span style={{ fontSize: "var(--text-xs)", color: "var(--ink-secondary)" }}>
                          {detail.subtitle}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
                <Dialog.Close className="btn btn-icon" aria-label="Close entity drawer">
                  <X size={16} aria-hidden="true" />
                </Dialog.Close>
              </div>

              {entity.liveOnly && (
                <div className="info-banner" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
                  <span style={{ fontSize: "var(--text-xs)", color: "var(--ink-secondary)" }}>
                    Appears in your Live Spotify snapshot with no plays in your loaded Static Export yet.
                  </span>
                  {entity.liveFallback?.spotifyUrl && (
                    <a
                      href={entity.liveFallback.spotifyUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="btn"
                      style={{ fontSize: "0.74rem", padding: "4px 9px", textDecoration: "none" }}
                    >
                      Open in Spotify <ExternalLink size={12} aria-hidden="true" />
                    </a>
                  )}
                </div>
              )}

              {!entity.liveOnly && Boolean(filters) && (
              <div
                className="seg-control"
                role="tablist"
                aria-label="Entity detail sections"
                style={{ width: "100%", display: "grid", gridTemplateColumns: "1fr 1fr" }}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "timeline"}
                  className={`seg-btn ${activeTab === "timeline" ? "active" : ""}`}
                  onClick={() => setActiveTab("timeline")}
                  style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 6 }}
                >
                  <TrendingUp size={13} aria-hidden="true" /> Timeline
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "info"}
                  className={`seg-btn ${activeTab === "info" ? "active" : ""}`}
                  onClick={() => setActiveTab("info")}
                  style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 6 }}
                >
                  <BookOpen size={13} aria-hidden="true" /> {infoLabel}
                </button>
              </div>
              )}

              {error ? (
                <div className="error-banner" role="alert">
                  <span>{error}</span>
                  <button type="button" className="btn" onClick={loadDetail}>
                    <RefreshCw size={13} aria-hidden="true" /> Retry
                  </button>
                </div>
              ) : loading || !detail || !metrics || detail.key !== entity.key || detail.entity_type !== entity.type ? (
                <div className="loading-state">Loading listening details…</div>
              ) : activeTab === "info" ? (
                <EntityInfoTab
                  key={`${entity.type}:${entity.key}`}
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
                  showLiveSpotify={Boolean(entity.liveOnly || !filters)}
                  layout="vertical"
                  accent={accent}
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
                      transition: "opacity 140ms var(--ease-out)",
                    }}
                  >
                    <div className="kpi-card" style={{ padding: 11 }}>
                      <div className="kpi-label">Plays</div>
                      <div className="kpi-value" style={{ fontSize: "1.2rem" }}>
                        {metrics.plays.toLocaleString()}
                      </div>
                    </div>
                    <div className="kpi-card" style={{ padding: 11 }}>
                      <div className="kpi-label">Hours</div>
                      <div className="kpi-value" style={{ fontSize: "1.2rem" }}>
                        {metrics.hours}h
                      </div>
                    </div>
                    <div className="kpi-card" style={{ padding: 11 }}>
                      <div className="kpi-label">Skip Rate</div>
                      <div className="kpi-value" style={{ fontSize: "1.2rem" }}>
                        {Math.round(metrics.skip_rate * 100)}%
                      </div>
                    </div>
                  </div>

                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6, fontSize: "var(--text-xs)", color: "var(--ink-secondary)" }}>
                    {detail.first_played && detail.last_played && (
                      <span className="pill" title="All-time listening span within current global filter">
                        <Calendar size={11} aria-hidden="true" />
                        {detail.first_played} – {detail.last_played}
                      </span>
                    )}
                    {metrics.peak_label && metrics.peak_plays > 0 && (
                      <span className="pill pill-emerald">
                        Peak: {metrics.peak_label} ({formatCount(metrics.peak_plays, "play", "plays")})
                      </span>
                    )}
                    {detail.release_year && <span className="pill">Released {detail.release_year}</span>}
                    <span className="pill tabular">Shuffle {Math.round(metrics.shuffle_rate * 100)}%</span>
                  </div>

                  {(detail.broad_genres.length > 0 || detail.raw_genres.length > 0) && (
                    <div>
                      <div className="nav-section-label" style={{ padding: 0, marginBottom: 6 }}>
                        Genres &amp; Tags
                      </div>
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                        {detail.broad_genres.map((g) => (
                          <button
                            key={g}
                            type="button"
                            className="pill"
                            style={{
                              borderColor: colorForGenre(g),
                              color: colorForGenre(g),
                              background: "rgba(245, 241, 234, 0.03)",
                            }}
                            onClick={() => onInspect({ type: "genre", key: g })}
                          >
                            {g}
                          </button>
                        ))}
                        {detail.raw_genres.slice(0, 6).map((tag) => (
                          <button
                            key={tag}
                            type="button"
                            className="pill"
                            style={{ cursor: "pointer", background: "rgba(245, 241, 234, 0.03)" }}
                            onClick={() => onInspect({ type: "genre", key: tag })}
                          >
                            {tag}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div>
                    <div className="nav-section-label" style={{ padding: 0, marginBottom: 6 }}>
                      Listening Timeline
                    </div>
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
                      <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-muted)", padding: "8px 0" }}>
                        No timeline data in the active global filter.
                      </div>
                    )}
                  </div>

                  {entity.type === "track" && activeFilter && metrics.plays === 0 && (
                    <ZeroPlaySliceBanner
                      label={activeFilter.label}
                      onReset={() => setSliceState(resetTimelineSlice())}
                    />
                  )}

                  {entity.type !== "track" && (metrics.top_children.length > 0 || activeFilter !== null) && (
                    <div style={{ opacity: isSliceLoading ? 0.65 : 1, transition: "opacity 140ms var(--ease-out)" }}>
                      <div
                        className="nav-section-label"
                        style={{
                          padding: 0,
                          marginBottom: 8,
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 6,
                        }}
                      >
                        <span>Top {metrics.children_type === "artist" ? "Artists" : "Tracks"}</span>
                        {activeFilter && (
                          <span
                            style={{
                              fontSize: "0.7rem",
                              color: "var(--accent)",
                              fontWeight: 600,
                              textTransform: "none",
                              letterSpacing: 0,
                            }}
                          >
                            {activeFilter.label}
                          </span>
                        )}
                      </div>
                      {metrics.top_children.length > 0 ? (
                        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                          {metrics.top_children.slice(0, 8).map((c) => (
                            <button
                              key={c.key}
                              type="button"
                              className="btn btn-ghost"
                              onClick={() =>
                                onInspect({
                                  type: metrics.children_type,
                                  key: c.key,
                                  initialTimelineSlice: createInheritedSliceState(sliceState),
                                })
                              }
                              style={{
                                justifyContent: "space-between",
                                width: "100%",
                                padding: "7px 10px",
                                border: "1px solid var(--border-hairline)",
                                background: "rgba(245, 241, 234, 0.025)",
                                color: "var(--ink-primary)",
                                fontSize: "var(--text-sm)",
                              }}
                              title={c.name}
                            >
                              <span className="clamp-1">{c.name}</span>
                              <span className="mono" style={{ color: "var(--ink-secondary)", marginInlineStart: 10 }}>
                                {c.plays} · {c.hours}h
                              </span>
                            </button>
                          ))}
                        </div>
                      ) : (
                        <ZeroPlaySliceBanner
                          label={activeFilter?.label ?? ""}
                          onReset={() => setSliceState(resetTimelineSlice())}
                        />
                      )}
                    </div>
                  )}

                  {detail.neighbors.length > 0 && (
                    <div>
                      <div
                        className="nav-section-label"
                        style={{ padding: 0, marginBottom: 8, display: "flex", alignItems: "center", gap: 5 }}
                      >
                        <Link2 size={12} aria-hidden="true" /> Frequently Played Together (Same Session)
                      </div>
                      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                        {detail.neighbors.map((nb) => (
                          <button
                            key={nb.key}
                            type="button"
                            className="btn btn-ghost"
                            onClick={() =>
                              onInspect({ type: entity.type === "track" ? "track" : "artist", key: nb.key })
                            }
                            style={{
                              justifyContent: "space-between",
                              width: "100%",
                              height: "auto",
                              padding: "8px 10px",
                              border: "1px solid var(--accent-border)",
                              background: "var(--accent-soft)",
                              color: "var(--ink-primary)",
                              textAlign: "start",
                            }}
                            title={nb.name}
                          >
                            <div style={{ minWidth: 0 }}>
                              <div className="clamp-1" style={{ fontSize: "var(--text-sm)" }}>
                                {nb.name}
                              </div>
                              {entity.type === "track" && nb.subtitle && (
                                <div style={{ fontSize: "0.72rem", color: "var(--ink-muted)" }}>{nb.subtitle}</div>
                              )}
                            </div>
                            <span className="mono pill">{nb.weight} links</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </>
          )}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
};

const ZeroPlaySliceBanner: React.FC<{ label: string; onReset: () => void }> = ({ label, onReset }) => (
  <div
    style={{
      display: "flex",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
      padding: "8px 10px",
      borderRadius: "var(--radius-sm)",
      background: "rgba(245, 241, 234, 0.03)",
      border: "1px solid var(--border-hairline)",
      fontSize: "var(--text-xs)",
      color: "var(--ink-secondary)",
    }}
  >
    <span>No plays during {label}.</span>
    <button
      type="button"
      className="btn"
      style={{ padding: "3px 8px", minHeight: 26, fontSize: "0.72rem" }}
      onClick={onReset}
    >
      <RotateCcw size={11} aria-hidden="true" /> Reset
    </button>
  </div>
);
