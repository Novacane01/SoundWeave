import React, { useCallback, useEffect, useRef, useState } from "react";
import { Activity, ArrowDownRight, ArrowUpRight, RefreshCw, Sparkles, X } from "lucide-react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api } from "../api";
import { RefetchBar } from "./RefetchBar";
import { CHART_AXIS_TICK, CHART_GRID_STROKE, CHART_TOOLTIP_STYLE, colorForGenre } from "../colors";
import type {
  Dataset,
  GenreTimelineResponse,
  GlobalFilters,
  ScopeMode,
  SpotifyConnectionStatus,
  SpotifyLiveGenreTimelineResponse,
} from "../types";
import type { SelectedEntity } from "./EntityDrawer";
import {
  EmptyLast12mCard,
  ScopeToggleBar,
  StaticFallbackBanner,
  useResolvedScope,
} from "./ScopeBar";
import { InfoTip, Tooltip as HoverTooltip } from "./Tooltip";

interface GenreTimelineViewProps {
  filters: GlobalFilters | null;
  activeDataset?: Dataset;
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

export const GenreTimelineView: React.FC<GenreTimelineViewProps> = ({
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
  const [data, setData] = useState<GenreTimelineResponse | null>(null);
  const [liveData, setLiveData] = useState<SpotifyLiveGenreTimelineResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncingLive, setSyncingLive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);

  const [granularity, setGranularity] = useState<"year" | "quarter" | "month">("quarter");
  const [level, setLevel] = useState<"broad" | "subgenre">("broad");
  const [parentGenre, setParentGenre] = useState<string>("");
  const [chartStyle, setChartStyle] = useState<"stream" | "stacked" | "share">("stream");
  const [topN, setTopN] = useState<number>(10);
  const [debouncedTopN, setDebouncedTopN] = useState<number>(10);
  const [includeUnclassified, setIncludeUnclassified] = useState<boolean>(false);

  const lastKeyRef = useRef<string>("");
  const liveReqIdRef = useRef(0);

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedTopN(topN), 180);
    return () => window.clearTimeout(t);
  }, [topN]);

  const resolved = useResolvedScope(
    filters,
    activeDataset,
    spotifyStatus,
    scopeMode,
    useDatasetLatest12m
  );
  const { showLiveSpotify, showEmptyLast12mFallback, effectiveStaticFilters } = resolved;

  const fetchLiveGenres = useCallback(
    async (forceRefresh = false) => {
      const reqId = ++liveReqIdRef.current;
      if (forceRefresh) {
        setSyncingLive(true);
      } else {
        setLoading(true);
      }
      setError(null);
      try {
        const res = await api.getSpotifyLiveGenres({
          level,
          parentGenre: level === "subgenre" && parentGenre ? parentGenre : undefined,
          topN: debouncedTopN,
          valueMode: chartStyle === "share" ? "share" : "score",
          includeUnclassified,
          refresh: forceRefresh,
        });
        if (reqId !== liveReqIdRef.current) return;
        setLiveData(res);
      } catch (err: unknown) {
        if (reqId !== liveReqIdRef.current) return;
        setError(err instanceof Error ? err.message : "Unable to load live genre evolution.");
      } finally {
        if (reqId === liveReqIdRef.current) {
          setLoading(false);
          setSyncingLive(false);
        }
      }
    },
    [level, parentGenre, debouncedTopN, chartStyle, includeUnclassified]
  );

  // Fetch static genre timeline
  useEffect(() => {
    if (!isActive || showLiveSpotify || showEmptyLast12mFallback || !effectiveStaticFilters) return;
    const valueMode = chartStyle === "share" ? "share" : "hours";
    const resolvedParent = level === "subgenre" && parentGenre ? parentGenre : undefined;
    const reqKey = JSON.stringify({
      effectiveStaticFilters,
      granularity,
      level,
      parentGenre: resolvedParent,
      topN: debouncedTopN,
      valueMode,
      includeUnclassified,
      cacheEpoch,
      retryNonce,
    });
    if (lastKeyRef.current === reqKey) return;

    let active = true;
    setLoading(true);
    setError(null);
    api
      .getGenreTimeline(effectiveStaticFilters, {
        granularity,
        level,
        parentGenre: resolvedParent,
        topN: debouncedTopN,
        valueMode,
        includeUnclassified,
      })
      .then((res) => {
        if (active) {
          setData(res);
          lastKeyRef.current = reqKey;
        }
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : "Unable to load genre timeline.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [
    effectiveStaticFilters,
    granularity,
    level,
    parentGenre,
    chartStyle,
    debouncedTopN,
    includeUnclassified,
    isActive,
    showLiveSpotify,
    showEmptyLast12mFallback,
    cacheEpoch,
    retryNonce,
  ]);

  // Fetch live Spotify genre evolution across 12m -> 6m -> 4w
  useEffect(() => {
    if (!isActive || !showLiveSpotify) return;
    fetchLiveGenres(false);
  }, [isActive, showLiveSpotify, fetchLiveGenres, cacheEpoch]);

  const drillIntoBroad = (genre: string) => {
    if (genre === "Other" || genre === "Unclassified") return;
    if (level === "broad") {
      setParentGenre(genre);
      setLevel("subgenre");
    } else if (!showLiveSpotify) {
      onInspect({ type: "genre", key: genre });
    }
  };

  const modeSwitcherBar = (
    <ScopeToggleBar
      scopeMode={scopeMode}
      onChangeScopeMode={onChangeScopeMode}
      activeDataset={activeDataset}
      filters={filters}
      spotifyStatus={spotifyStatus}
      resolved={resolved}
      liveCaption="Live genre momentum (12m → 6m → 4w)"
    />
  );

  if (showEmptyLast12mFallback) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        {modeSwitcherBar}
        <EmptyLast12mCard
          activeDataset={activeDataset}
          resolved={resolved}
          featureName="Genre Evolution across 12 Months → 6 Months → 4 Weeks"
          onGoToConnect={onGoToEnrichment}
          onUseDatasetLatest12m={() => onChangeUseDatasetLatest12m(true)}
        />
      </div>
    );
  }

  const activeSeries = showLiveSpotify ? liveData?.series || [] : data?.series || [];
  const activeTimeline = showLiveSpotify ? liveData?.timeline || [] : data?.timeline || [];
  const coveragePct = showLiveSpotify
    ? Math.round((liveData?.coverage?.ratio || 0) * 100)
    : Math.round((data?.coverage.ratio || 0) * 100);
  const hasData = activeSeries.length > 0;
  const momentGenre = showLiveSpotify ? liveData?.genre_of_the_moment || null : null;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {modeSwitcherBar}

      {scopeMode === "last12m" && !resolved.isSpotifyConnected && (
        <StaticFallbackBanner
          resolved={resolved}
          useDatasetLatest12m={useDatasetLatest12m}
          onResetDatasetLatest12m={() => onChangeUseDatasetLatest12m(false)}
          onGoToConnect={onGoToEnrichment}
        />
      )}

      {showLiveSpotify && (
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
            <span className="pill pill-emerald">Live Trajectory: 12m → 6m → 4w</span>
            {momentGenre && (
              <span style={{ color: "var(--text-secondary)" }}>
                Genre of the Moment:{" "}
                <strong style={{ color: colorForGenre(momentGenre.genre) }}>{momentGenre.genre}</strong>{" "}
                <span className="mono" style={{ color: "var(--accent-emerald)", fontSize: 11.5 }}>
                  ({momentGenre.share_4w}% in 4w
                  {momentGenre.delta_4w_vs_12m !== 0
                    ? `, ${momentGenre.delta_4w_vs_12m > 0 ? "+" : ""}${momentGenre.delta_4w_vs_12m}% vs 12m`
                    : ""}
                  )
                </span>
              </span>
            )}
          </div>
          <button
            className="btn"
            onClick={() => fetchLiveGenres(true)}
            disabled={syncingLive}
            style={{ padding: "5px 10px", fontSize: 12 }}
          >
            <RefreshCw size={13} className={syncingLive ? "spin-icon" : undefined} />
            {syncingLive ? "Syncing..." : "Sync Live Data"}
          </button>
        </div>
      )}

      {error && (
        <div className="error-banner" role="alert">
          <span>Unable to load genre evolution. {error}</span>
          <button
            type="button"
            className="btn"
            onClick={() => (showLiveSpotify ? fetchLiveGenres(true) : setRetryNonce((n) => n + 1))}
          >
            Retry
          </button>
        </div>
      )}

      {((!showLiveSpotify && data && coveragePct < 35) || (showLiveSpotify && liveData && coveragePct < 35)) && (
        <div className="notice-banner" style={{ marginBottom: 0 }}>
          <div>
            <strong>Genre coverage is currently {coveragePct}%</strong>{" "}
            {!showLiveSpotify && data
              ? `(${data.coverage.classified_streams.toLocaleString()} / ${data.coverage.total_streams.toLocaleString()} streams)`
              : liveData?.coverage
              ? `(${liveData.coverage.classified_slots} / ${liveData.coverage.total_slots} top artist slots)`
              : ""}
            . Run Enrichment in Datasets &amp; Spotify to tag more artists and unlock full genre evolution.
          </div>
          <button className="btn btn-primary" onClick={onGoToEnrichment}>
            <Sparkles size={14} /> Enrich Genres
          </button>
        </div>
      )}

      <div className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">
              <Activity size={16} color="var(--accent)" />
              {level === "subgenre" && parentGenre
                ? `Subgenre Evolution inside ${parentGenre}`
                : level === "subgenre"
                ? showLiveSpotify
                  ? "Live Subgenre Shift (12m → 6m → 4w)"
                  : "Subgenre Evolution Over Time"
                : showLiveSpotify
                ? "Live Broad Genre Shift (12m → 6m → 4w)"
                : "Broad Genre Evolution Over Time"}
            </h3>
            <p className="card-sub">
              {showLiveSpotify
                ? level === "subgenre" && parentGenre
                  ? `Rank-weighted subgenre share inside ${parentGenre} across Spotify's Last 12 Months, 6 Months, and 4 Weeks windows`
                  : "Rank-weighted genre share across Spotify's Last 12 Months, Last 6 Months, and Last 4 Weeks windows"
                : level === "broad"
                ? "Click any broad genre chip below to drill down into its subgenres over time"
                : parentGenre
                ? `Showing granular subgenres belonging to ${parentGenre}`
                : "Showing top granular subgenre tags across your listening history"}
            </p>
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
            {level === "subgenre" && parentGenre && (
              <HoverTooltip content="Clear broad genre filter and view all subgenres">
                <button
                  type="button"
                  className="pill"
                  onClick={() => setParentGenre("")}
                  style={{
                    cursor: "pointer",
                    background: "var(--accent-soft)",
                    borderColor: "var(--accent-border)",
                    color: "var(--text-primary)",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                    padding: "5px 10px",
                    fontWeight: 500,
                  }}
                >
                  <span>Inside: {parentGenre}</span>
                  <X size={12} aria-hidden="true" />
                </button>
              </HoverTooltip>
            )}

            <div className="seg-control">
              <HoverTooltip content="Group artists into 16 curated broad genres (e.g., Rock, Electronic, Jazz) using taxonomy rules and your overrides.">
                <button
                  className={`seg-btn ${level === "broad" ? "active" : ""}`}
                  onClick={() => {
                    setLevel("broad");
                    setParentGenre("");
                  }}
                >
                  Broad
                </button>
              </HoverTooltip>
              <HoverTooltip content="Show granular subgenre tags (e.g., shoegaze, math rock). Each artist's weight is split evenly across their top 2 tags.">
                <button
                  className={`seg-btn ${level === "subgenre" ? "active" : ""}`}
                  onClick={() => {
                    setLevel("subgenre");
                    setParentGenre("");
                  }}
                >
                  Subgenres
                </button>
              </HoverTooltip>
            </div>

            <div className="seg-control">
              <HoverTooltip content="Centered organic flow (wiggle baseline) — makes rising and fading genre eras easy to spot visually.">
                <button
                  className={`seg-btn ${chartStyle === "stream" ? "active" : ""}`}
                  onClick={() => setChartStyle("stream")}
                >
                  Streamgraph
                </button>
              </HoverTooltip>
              <HoverTooltip
                content={
                  showLiveSpotify
                    ? "Zero-anchored stacked rank-weighted score across Spotify's three recency windows."
                    : "Zero-anchored stacked area showing true cumulative listening hours per period."
                }
              >
                <button
                  className={`seg-btn ${chartStyle === "stacked" ? "active" : ""}`}
                  onClick={() => setChartStyle("stacked")}
                >
                  {showLiveSpotify ? "Stacked Score" : "Stacked Hours"}
                </button>
              </HoverTooltip>
              <HoverTooltip content="Normalizes every period to 100% so you can compare genre proportions directly.">
                <button
                  className={`seg-btn ${chartStyle === "share" ? "active" : ""}`}
                  onClick={() => setChartStyle("share")}
                >
                  100% Share
                </button>
              </HoverTooltip>
            </div>

            {!showLiveSpotify && (
              <div className="seg-control">
                {(["year", "quarter", "month"] as const).map((g) => (
                  <button
                    key={g}
                    className={`seg-btn ${granularity === g ? "active" : ""}`}
                    onClick={() => setGranularity(g)}
                    style={{ textTransform: "capitalize" }}
                  >
                    {g}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            gap: 18,
            marginBottom: 14,
            fontSize: 12,
            color: "var(--text-secondary)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ display: "inline-flex", alignItems: "center" }}>
              Top genres:
              <InfoTip content="Number of individual top genres shown as distinct colored bands; all remaining genres are rolled into 'Other'." />
            </span>
            <input
              type="range"
              min={4}
              max={16}
              value={topN}
              onChange={(e) => setTopN(Number(e.target.value))}
              style={{ width: 95 }}
            />
            <span className="mono" style={{ color: "var(--text-primary)" }}>{topN}</span>
          </div>

          <HoverTooltip content="Include untagged artists as an 'Unclassified' band.">
            <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={includeUnclassified}
                onChange={(e) => setIncludeUnclassified(e.target.checked)}
              />
              Show unclassified
            </label>
          </HoverTooltip>

          <span className="mono" style={{ marginLeft: "auto", color: "var(--text-muted)" }}>
            Coverage: {coveragePct}%
          </span>
        </div>

        {loading && !hasData ? (
          <div className="loading-state">Building genre timeline...</div>
        ) : !hasData ? (
          <div className="loading-state" style={{ flexDirection: "column", gap: 12 }}>
            <div>No enriched genre tags found for the current view.</div>
            <button className="btn btn-primary" onClick={onGoToEnrichment}>
              <Sparkles size={14} /> Run Genre Enrichment Now
            </button>
          </div>
        ) : (
          <div className="refetch-surface" style={{ height: 420, width: "100%" }}>
            <RefetchBar active={(loading || syncingLive) && hasData} label="Updating genre evolution" />
            <div
              className={(loading || syncingLive) && hasData ? "content-updating" : undefined}
              aria-busy={(loading || syncingLive) && hasData}
              style={{ height: "100%", width: "100%" }}
            >
            <ResponsiveContainer>
              <AreaChart
                data={activeTimeline}
                stackOffset={chartStyle === "stream" ? "wiggle" : chartStyle === "share" ? "expand" : "none"}
                margin={{ top: 10, right: 16, left: 0, bottom: 10 }}
              >
                <CartesianGrid stroke={CHART_GRID_STROKE} vertical={false} />
                <XAxis dataKey="period" tick={CHART_AXIS_TICK} minTickGap={22} />
                <YAxis
                  tick={CHART_AXIS_TICK}
                  width={44}
                  tickFormatter={(v) => (chartStyle === "share" ? `${Math.round(v * 100)}%` : `${Math.round(v)}`)}
                />
                <Tooltip
                  contentStyle={CHART_TOOLTIP_STYLE}
                  formatter={(value: number, name: string) => [
                    chartStyle === "share" ? `${value}%` : showLiveSpotify ? `${value} pts` : `${value} hrs`,
                    name,
                  ]}
                />
                {activeSeries.map((genre, idx) => {
                  const col = colorForGenre(genre, idx);
                  return (
                    <Area
                      key={genre}
                      type="monotone"
                      dataKey={genre}
                      stackId="1"
                      stroke={col}
                      fill={col}
                      fillOpacity={0.78}
                      strokeWidth={1.3}
                    />
                  );
                })}
              </AreaChart>
            </ResponsiveContainer>
            </div>
          </div>
        )}
      </div>

      {/* Interactive Genre Breakdown Chips */}
      {hasData && (
        <div
          className={`card${(loading || syncingLive) && hasData ? " content-updating" : ""}`}
          aria-busy={(loading || syncingLive) && hasData}
        >
          <div className="card-header">
            <div>
              <h3 className="card-title">
                {level === "broad"
                  ? "Broad Genre Share (Click to Drill Down)"
                  : parentGenre
                  ? `Top Subgenres inside ${parentGenre}`
                  : "Top Subgenres"}
              </h3>
              <p className="card-sub">
                {showLiveSpotify
                  ? "Weighted share across your Last 12 Months, 6 Months, and 4 Weeks top artists"
                  : "Ranked by listening hours within the active date window"}
              </p>
            </div>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(225px, 1fr))", gap: 10 }}>
            {showLiveSpotify
              ? (liveData?.summary || []).map((item, idx) => {
                  const col = colorForGenre(item.genre, idx);
                  const rising = item.delta_4w_vs_12m > 0;
                  const falling = item.delta_4w_vs_12m < 0;
                  return (
                    <button
                      key={item.genre}
                      type="button"
                      onClick={() => drillIntoBroad(item.genre)}
                      disabled={!(level === "broad" && item.genre !== "Other" && item.genre !== "Unclassified")}
                      style={{
                        padding: "11px 13px",
                        borderRadius: 10,
                        background: "rgba(245, 241, 234, 0.025)",
                        border: `1px solid ${col}44`,
                        cursor:
                          level === "broad" && item.genre !== "Other" && item.genre !== "Unclassified"
                            ? "pointer"
                            : "default",
                        display: "flex",
                        flexDirection: "column",
                        gap: 6,
                        textAlign: "start",
                        color: "inherit",
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                        <span style={{ display: "flex", alignItems: "center", gap: 7, fontWeight: 600, fontSize: 13 }}>
                          <span style={{ width: 9, height: 9, borderRadius: 99, background: col, flexShrink: 0 }} />
                          {item.genre}
                        </span>
                        <span className="mono" style={{ fontSize: 12, color: col }}>
                          {item.share_4w}% <span style={{ color: "var(--text-muted)", fontSize: 10.5 }}>4w</span>
                        </span>
                      </div>
                      <div className="progress-track" style={{ height: 5 }}>
                        <div
                          style={{
                            width: `${Math.min(100, item.share_4w || item.share)}%`,
                            height: "100%",
                            background: col,
                            borderRadius: 99,
                          }}
                        />
                      </div>
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          fontSize: 11,
                          color: "var(--text-muted)",
                        }}
                      >
                        <span className="mono">
                          12m {item.share_12m}% → 6m {item.share_6m}%
                        </span>
                        <span
                          className="mono"
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 2,
                            color: rising ? "var(--accent)" : falling ? "var(--accent-rose)" : "var(--text-muted)",
                            fontWeight: 600,
                          }}
                        >
                          {rising ? <ArrowUpRight size={12} /> : falling ? <ArrowDownRight size={12} /> : null}
                          {rising ? `+${item.delta_4w_vs_12m}%` : `${item.delta_4w_vs_12m}%`}
                        </span>
                      </div>
                    </button>
                  );
                })
              : (data?.summary || []).map((item, idx) => {
                  const col = colorForGenre(item.genre, idx);
                  return (
                    <div
                      key={item.genre}
                      style={{
                        padding: "11px 13px",
                        borderRadius: 10,
                        background: "rgba(245, 241, 234, 0.025)",
                        border: `1px solid ${col}44`,
                        display: "flex",
                        flexDirection: "column",
                        gap: 6,
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => drillIntoBroad(item.genre)}
                        style={{
                          border: 0,
                          background: "transparent",
                          padding: 0,
                          color: "inherit",
                          cursor: "pointer",
                          display: "flex",
                          flexDirection: "column",
                          gap: 6,
                          width: "100%",
                          textAlign: "start",
                        }}
                      >
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, width: "100%" }}>
                          <span style={{ display: "flex", alignItems: "center", gap: 7, fontWeight: 600, fontSize: 13 }}>
                            <span style={{ width: 9, height: 9, borderRadius: 99, background: col, flexShrink: 0 }} aria-hidden="true" />
                            {item.genre}
                          </span>
                          <span className="mono" style={{ fontSize: 12, color: col }}>
                            {item.share}%
                          </span>
                        </div>
                        <div className="progress-track" style={{ height: 5, width: "100%" }}>
                          <div style={{ width: `${Math.min(100, item.share)}%`, height: "100%", background: col, borderRadius: 99 }} />
                        </div>
                      </button>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 11, color: "var(--ink-muted)" }}>
                        <span className="mono">{item.value} hrs</span>
                        <button
                          type="button"
                          className="btn"
                          style={{ padding: "2px 8px", minHeight: 26, fontSize: "0.72rem" }}
                          onClick={() => onInspect({ type: "genre", key: item.genre })}
                        >
                          Inspect
                        </button>
                      </div>
                    </div>
                  );
                })}
          </div>
        </div>
      )}
    </div>
  );
};
