import React, { useMemo } from "react";
import { CalendarClock, Database, Link2, Radio } from "lucide-react";
import type { Dataset, GlobalFilters, ScopeMode, SpotifyConnectionStatus } from "../types";
import { Tooltip } from "./Tooltip";

export interface ResolvedScope {
  isSpotifyConnected: boolean;
  hasDataset: boolean;
  showLiveSpotify: boolean;
  showEmptyLast12mFallback: boolean;
  effectiveStaticFilters: GlobalFilters | null;
  todayIso: string;
  twelveMonthsAgoIso: string;
  datasetMaxDate: string;
  datasetLatestStartIso: string;
  staticHasLast12m: boolean;
}

function isoDateOffsetMonths(baseDate: Date, deltaMonths: number): string {
  const d = new Date(baseDate.getTime());
  d.setMonth(d.getMonth() + deltaMonths);
  return d.toISOString().slice(0, 10);
}

export function useResolvedScope(
  filters: GlobalFilters | null,
  activeDataset: Dataset | undefined,
  spotifyStatus: SpotifyConnectionStatus | null,
  scopeMode: ScopeMode,
  useDatasetLatest12m: boolean
): ResolvedScope {
  const isSpotifyConnected = Boolean(spotifyStatus?.connected);
  const hasDataset = Boolean(activeDataset && filters);

  const bounds = useMemo(() => {
    const now = new Date();
    const today = now.toISOString().slice(0, 10);
    const twelveAgo = isoDateOffsetMonths(now, -12);
    const maxDate = activeDataset?.max_ts ? activeDataset.max_ts.slice(0, 10) : "";
    let latestStart = "";
    if (maxDate) {
      const parsedMax = new Date(`${maxDate}T00:00:00Z`);
      if (!Number.isNaN(parsedMax.getTime())) {
        latestStart = isoDateOffsetMonths(parsedMax, -12);
        const minDate = activeDataset?.min_ts ? activeDataset.min_ts.slice(0, 10) : "";
        if (minDate && latestStart < minDate) {
          latestStart = minDate;
        }
      }
    }
    return {
      todayIso: today,
      twelveMonthsAgoIso: twelveAgo,
      datasetMaxDate: maxDate,
      datasetLatestStartIso: latestStart,
      staticHasLast12m: Boolean(maxDate && maxDate >= twelveAgo),
    };
  }, [activeDataset?.min_ts, activeDataset?.max_ts]);

  const showLiveSpotify = isSpotifyConnected && (scopeMode === "last12m" || !hasDataset);
  const showEmptyLast12mFallback =
    scopeMode === "last12m" &&
    !isSpotifyConnected &&
    hasDataset &&
    !bounds.staticHasLast12m &&
    !useDatasetLatest12m;

  const effectiveStaticFilters = useMemo<GlobalFilters | null>(() => {
    if (!filters) return null;
    if (scopeMode === "last12m" && !isSpotifyConnected) {
      if (useDatasetLatest12m && bounds.datasetMaxDate) {
        return {
          ...filters,
          startDate: bounds.datasetLatestStartIso,
          endDate: bounds.datasetMaxDate,
        };
      }
      return {
        ...filters,
        startDate: bounds.twelveMonthsAgoIso,
        endDate: bounds.todayIso,
      };
    }
    return filters;
  }, [
    filters,
    scopeMode,
    isSpotifyConnected,
    useDatasetLatest12m,
    bounds.datasetMaxDate,
    bounds.datasetLatestStartIso,
    bounds.twelveMonthsAgoIso,
    bounds.todayIso,
  ]);

  return {
    isSpotifyConnected,
    hasDataset,
    showLiveSpotify,
    showEmptyLast12mFallback,
    effectiveStaticFilters,
    ...bounds,
  };
}

interface ScopeToggleBarProps {
  scopeMode: ScopeMode;
  onChangeScopeMode: (mode: ScopeMode) => void;
  activeDataset?: Dataset;
  filters: GlobalFilters | null;
  spotifyStatus: SpotifyConnectionStatus | null;
  resolved: ResolvedScope;
  liveCaption?: string;
}

export const ScopeToggleBar: React.FC<ScopeToggleBarProps> = ({
  scopeMode,
  onChangeScopeMode,
  activeDataset,
  filters,
  spotifyStatus,
  resolved,
  liveCaption = "Live Spotify data",
}) => {
  const effectiveScope: ScopeMode = !resolved.hasDataset && resolved.isSpotifyConnected ? "last12m" : scopeMode;

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        flexWrap: "wrap",
        gap: 12,
      }}
    >
      <div className="seg-control" role="group" aria-label="Listening Scope" style={{ padding: 3 }}>
        <button
          type="button"
          aria-pressed={effectiveScope === "last12m"}
          className={`seg-btn ${effectiveScope === "last12m" ? "active" : ""}`}
          onClick={() => onChangeScopeMode("last12m")}
          style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "6px 12px" }}
        >
          <Radio size={13} color={resolved.isSpotifyConnected ? "var(--accent)" : undefined} aria-hidden="true" />
          Last 12 Months
          {resolved.isSpotifyConnected ? (
            <span
              style={{
                width: 6,
                height: 6,
                borderRadius: "50%",
                background: "var(--accent)",
                display: "inline-block",
              }}
              aria-hidden="true"
            />
          ) : (
            <span style={{ fontSize: 10.5, color: "var(--text-muted)" }}>(Export Fallback)</span>
          )}
        </button>
        <Tooltip
          content={
            resolved.hasDataset
              ? undefined
              : "Import a Spotify export in Datasets & Spotify to view All-Time Export"
          }
        >
          <button
            type="button"
            aria-pressed={effectiveScope === "export"}
            aria-disabled={!resolved.hasDataset}
            className={`seg-btn ${effectiveScope === "export" ? "active" : ""}`}
            onClick={() => {
              if (!resolved.hasDataset) return;
              onChangeScopeMode("export");
            }}
            style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "6px 12px" }}
          >
            <Database size={13} aria-hidden="true" />
            All-Time Export
          </button>
        </Tooltip>
      </div>

      <div style={{ fontSize: 12, color: "var(--text-muted)", display: "flex", alignItems: "center", gap: 8 }}>
        {effectiveScope === "export" && activeDataset ? (
          <span>
            Viewing <strong style={{ color: "var(--text-secondary)" }}>{activeDataset.name}</strong> ·{" "}
            <span className="mono">
              {filters?.startDate || activeDataset.min_ts?.slice(0, 10) || "—"} →{" "}
              {filters?.endDate || activeDataset.max_ts?.slice(0, 10) || "—"}
            </span>
          </span>
        ) : resolved.isSpotifyConnected ? (
          <span>
            {liveCaption} from{" "}
            <strong style={{ color: "var(--accent-emerald)" }}>
              {spotifyStatus?.account?.display_name || "Spotify"}
            </strong>
          </span>
        ) : (
          <span>
            Spotify not connected · checking static export window{" "}
            <span className="mono">
              {resolved.twelveMonthsAgoIso} → {resolved.todayIso}
            </span>
          </span>
        )}
      </div>
    </div>
  );
};

interface EmptyLast12mCardProps {
  activeDataset?: Dataset;
  resolved: ResolvedScope;
  featureName: string;
  onGoToConnect: () => void;
  onUseDatasetLatest12m: () => void;
}

export const EmptyLast12mCard: React.FC<EmptyLast12mCardProps> = ({
  activeDataset,
  resolved,
  featureName,
  onGoToConnect,
  onUseDatasetLatest12m,
}) => {
  return (
    <div
      className="card"
      style={{
        padding: "36px 26px",
        textAlign: "center",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: 14,
        borderColor: "rgba(95, 168, 211, 0.28)",
      }}
    >
      <div
        style={{
          width: 52,
          height: 52,
          borderRadius: 14,
          background: "rgba(52, 199, 123, 0.12)",
          border: "1px solid rgba(52, 199, 123, 0.3)",
          display: "grid",
          placeItems: "center",
          color: "var(--accent)",
        }}
      >
        <CalendarClock size={24} />
      </div>

      <div style={{ maxWidth: 540 }}>
        <h3 style={{ margin: 0, fontSize: 17, fontFamily: "var(--font-display)" }}>
          No listening data in the last 12 months
        </h3>
        <p style={{ margin: "8px 0 0", fontSize: 13, color: "var(--text-secondary)", lineHeight: 1.55 }}>
          Your active static export (<strong>{activeDataset?.name || "Static Export"}</strong>) ends on{" "}
          <code className="mono" style={{ color: "var(--text-primary)" }}>
            {resolved.datasetMaxDate || "unknown date"}
          </code>
          , which falls before{" "}
          <code className="mono" style={{ color: "var(--text-primary)" }}>
            {resolved.twelveMonthsAgoIso}
          </code>
          . Connect your Spotify account to view live {featureName} for the last 12 months.
        </p>
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: 10, marginTop: 4 }}>
        <button className="btn btn-primary" onClick={onGoToConnect} style={{ padding: "9px 16px" }}>
          <Link2 size={14} /> Connect Spotify Account
        </button>
        {resolved.datasetMaxDate && resolved.datasetLatestStartIso && (
          <button className="btn" onClick={onUseDatasetLatest12m} style={{ padding: "9px 14px" }}>
            <CalendarClock size={14} /> View Export's Latest 12 Months ({resolved.datasetLatestStartIso.slice(0, 7)} →{" "}
            {resolved.datasetMaxDate.slice(0, 7)})
          </button>
        )}
      </div>
    </div>
  );
};

interface StaticFallbackBannerProps {
  resolved: ResolvedScope;
  useDatasetLatest12m: boolean;
  onResetDatasetLatest12m: () => void;
  onGoToConnect: () => void;
}

export const StaticFallbackBanner: React.FC<StaticFallbackBannerProps> = ({
  resolved,
  useDatasetLatest12m,
  onResetDatasetLatest12m,
  onGoToConnect,
}) => {
  return (
    <div className="notice-banner" style={{ marginBottom: 0 }}>
      <div>
        {useDatasetLatest12m ? (
          <>
            <strong>Showing your export's latest 12 months</strong> (
            <span className="mono">
              {resolved.datasetLatestStartIso} → {resolved.datasetMaxDate}
            </span>
            ) because no streams fall within the past 12 months. Connect Spotify for live recent listening stats.
          </>
        ) : (
          <>
            <strong>Static export fallback (last 12 months)</strong> — Spotify isn't connected, so you're viewing imported streams from{" "}
            <span className="mono">
              {resolved.twelveMonthsAgoIso} → {resolved.todayIso}
            </span>
            .
          </>
        )}
      </div>
      <div style={{ display: "flex", gap: 8, flexShrink: 0 }}>
        {useDatasetLatest12m && (
          <button className="btn" onClick={onResetDatasetLatest12m}>
            Back
          </button>
        )}
        <button className="btn btn-primary" onClick={onGoToConnect}>
          <Link2 size={13} /> Connect Spotify
        </button>
      </div>
    </div>
  );
};
