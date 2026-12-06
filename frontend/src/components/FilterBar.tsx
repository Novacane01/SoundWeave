import React from "react";
import { RefreshCw, RotateCcw, SlidersHorizontal } from "lucide-react";
import type { GlobalFilters } from "../types";
import { Tooltip } from "./Tooltip";

interface FilterBarProps {
  filters: GlobalFilters;
  minDateBound: string;
  maxDateBound: string;
  availableBroadGenres: string[];
  isLiveSpotifyScope?: boolean;
  isDateLockedToLast12m?: boolean;
  onChange: (next: GlobalFilters) => void;
  onReset: () => void;
  onRefresh: () => void;
  refreshing?: boolean;
}

const LIVE_DISABLED_TIP =
  "Applies to All-Time Export only — switch Listening Scope to All-Time Export to adjust.";
const LAST12M_DATE_TIP =
  "Date range is locked to the last 12 months — switch Listening Scope to All-Time Export to set custom dates.";

export const FilterBar: React.FC<FilterBarProps> = ({
  filters,
  minDateBound,
  maxDateBound,
  availableBroadGenres,
  isLiveSpotifyScope = false,
  isDateLockedToLast12m = false,
  onChange,
  onReset,
  onRefresh,
  refreshing = false,
}) => {
  const datesDisabled = isLiveSpotifyScope || isDateLockedToLast12m;
  const exportFiltersDisabled = isLiveSpotifyScope;
  const dateTip = isLiveSpotifyScope ? LIVE_DISABLED_TIP : LAST12M_DATE_TIP;

  const toggleMedia = (m: string) => {
    if (exportFiltersDisabled) return;
    const exists = filters.mediaTypes.includes(m);
    const next = exists
      ? filters.mediaTypes.filter((x) => x !== m)
      : [...filters.mediaTypes, m];
    onChange({ ...filters, mediaTypes: next.length ? next : ["music"] });
  };

  return (
    <header className="filter-bar" aria-label="Global analytics filters">
      <div
        className={`filter-group ${exportFiltersDisabled ? "filter-group-disabled" : ""}`}
        style={{ color: "var(--ink-primary)", fontWeight: 600 }}
        aria-hidden="true"
      >
        <SlidersHorizontal size={14} color={exportFiltersDisabled ? "var(--ink-muted)" : "var(--accent)"} />
      </div>

      <div className={`filter-group ${datesDisabled ? "filter-group-disabled" : ""}`}>
        <Tooltip placement="bottom" content={datesDisabled ? dateTip : "Start date for analytics queries."}>
          <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
            <label htmlFor="filter-start-date">From</label>
            <input
              id="filter-start-date"
              type="date"
              className="input mono"
              value={filters.startDate}
              min={minDateBound}
              max={maxDateBound}
              disabled={datesDisabled}
              onChange={(e) => onChange({ ...filters, startDate: e.target.value })}
            />
          </div>
        </Tooltip>
      </div>

      <div className={`filter-group ${datesDisabled ? "filter-group-disabled" : ""}`}>
        <Tooltip placement="bottom" content={datesDisabled ? dateTip : "End date for analytics queries."}>
          <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
            <label htmlFor="filter-end-date">To</label>
            <input
              id="filter-end-date"
              type="date"
              className="input mono"
              value={filters.endDate}
              min={minDateBound}
              max={maxDateBound}
              disabled={datesDisabled}
              onChange={(e) => onChange({ ...filters, endDate: e.target.value })}
            />
          </div>
        </Tooltip>
      </div>

      <div className={`filter-group ${exportFiltersDisabled ? "filter-group-disabled" : ""}`}>
        <Tooltip
          placement="bottom"
          content={
            exportFiltersDisabled
              ? LIVE_DISABLED_TIP
              : "Exclude plays shorter than this duration. The default 30s matches Spotify's stream count threshold and filters out accidental clicks."
          }
        >
          <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
            <label htmlFor="filter-min-play">Min Play</label>
            <input
              id="filter-min-play"
              type="range"
              min={0}
              max={180}
              step={10}
              value={filters.minSeconds}
              disabled={exportFiltersDisabled}
              style={{ width: 82 }}
              onChange={(e) => onChange({ ...filters, minSeconds: Number(e.target.value) })}
            />
            <span className="mono" style={{ minWidth: 32, color: "var(--ink-primary)" }}>
              {filters.minSeconds}s
            </span>
          </div>
        </Tooltip>
      </div>

      <div className={`filter-group ${exportFiltersDisabled ? "filter-group-disabled" : ""}`}>
        <Tooltip
          placement="bottom"
          content={
            exportFiltersDisabled
              ? LIVE_DISABLED_TIP
              : "Include streams flagged as skipped by Spotify. Skip Rate metrics and Skip Leaderboards always inspect all attempts regardless of this toggle."
          }
        >
          <label
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              cursor: exportFiltersDisabled ? "not-allowed" : "pointer",
              textTransform: "none",
              letterSpacing: "normal",
              fontSize: "var(--text-xs)",
              color: "var(--ink-secondary)",
            }}
          >
            <input
              type="checkbox"
              checked={filters.includeSkipped}
              disabled={exportFiltersDisabled}
              onChange={(e) => onChange({ ...filters, includeSkipped: e.target.checked })}
            />
            Include skipped
          </label>
        </Tooltip>
      </div>

      <div className={`filter-group ${exportFiltersDisabled ? "filter-group-disabled" : ""}`}>
        <Tooltip
          placement="bottom"
          content={
            exportFiltersDisabled
              ? LIVE_DISABLED_TIP
              : "Filter by playback intent: Intentional excludes shuffled plays (keeping albums, queues, and deliberate picks); Shuffle shows shuffled plays only."
          }
        >
          <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
            <label htmlFor="filter-playback-mode">Mode</label>
            <select
              id="filter-playback-mode"
              className="select"
              value={filters.shuffleMode}
              disabled={exportFiltersDisabled}
              onChange={(e) =>
                onChange({ ...filters, shuffleMode: e.target.value as GlobalFilters["shuffleMode"] })
              }
            >
              <option value="all">All plays</option>
              <option value="intentional_only">Intentional only</option>
              <option value="shuffle_only">Shuffle only</option>
            </select>
          </div>
        </Tooltip>
      </div>

      <div className={`filter-group ${exportFiltersDisabled ? "filter-group-disabled" : ""}`}>
        <Tooltip
          placement="bottom"
          content={
            exportFiltersDisabled
              ? LIVE_DISABLED_TIP
              : "Filter analytics to artists mapped to a specific broad genre. Run metadata enrichment in Datasets & Spotify for full coverage."
          }
        >
          <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
            <label htmlFor="filter-broad-genre">Genre</label>
            <select
              id="filter-broad-genre"
              className="select"
              value={filters.broadGenre}
              disabled={exportFiltersDisabled}
              onChange={(e) => onChange({ ...filters, broadGenre: e.target.value })}
            >
              <option value="">All genres</option>
              {availableBroadGenres.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
          </div>
        </Tooltip>
      </div>

      <div className={`filter-group ${exportFiltersDisabled ? "filter-group-disabled" : ""}`}>
        <Tooltip
          placement="bottom"
          content={
            exportFiltersDisabled
              ? LIVE_DISABLED_TIP
              : "Choose which Spotify media categories are included in analytics (at least one remains active)."
          }
        >
          <div className="seg-control" role="group" aria-label="Media types">
            {(["music", "podcast", "audiobook", "video"] as const).map((m) => {
              const active = filters.mediaTypes.includes(m);
              return (
                <button
                  key={m}
                  type="button"
                  aria-pressed={active}
                  disabled={exportFiltersDisabled}
                  className={`seg-btn ${active ? "active" : ""}`}
                  onClick={() => toggleMedia(m)}
                  style={{ textTransform: "capitalize" }}
                >
                  {m}
                </button>
              );
            })}
          </div>
        </Tooltip>
      </div>

      <div style={{ marginInlineStart: "auto", display: "flex", alignItems: "center", gap: 6 }}>
        <Tooltip placement="bottom" content="Recalculate analytics fresh from your loaded listening library.">
          <button
            type="button"
            className="btn"
            onClick={onRefresh}
            disabled={refreshing}
            style={{ padding: "5px 9px" }}
          >
            <RefreshCw size={13} className={refreshing ? "spin-icon" : undefined} aria-hidden="true" />
            {refreshing ? "Refreshing…" : "Refresh"}
          </button>
        </Tooltip>
        <span className={exportFiltersDisabled ? "filter-bar-disabled-wrap" : undefined}>
          <Tooltip
            placement="bottom"
            content={
              exportFiltersDisabled
                ? LIVE_DISABLED_TIP
                : "Reset all global filters back to the active dataset's defaults."
            }
          >
            <button
              type="button"
              className="btn btn-ghost"
              onClick={onReset}
              disabled={exportFiltersDisabled}
              style={{ padding: "5px 9px" }}
            >
              <RotateCcw size={13} aria-hidden="true" />
              Reset
            </button>
          </Tooltip>
        </span>
      </div>
    </header>
  );
};
