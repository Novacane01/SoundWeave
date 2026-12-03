import React from "react";
import { RefreshCw, RotateCcw, SlidersHorizontal } from "lucide-react";
import type { GlobalFilters } from "../types";
import { Tooltip } from "./Tooltip";

interface FilterBarProps {
  filters: GlobalFilters;
  minDateBound: string;
  maxDateBound: string;
  availableBroadGenres: string[];
  onChange: (next: GlobalFilters) => void;
  onReset: () => void;
  onRefresh: () => void;
  refreshing?: boolean;
}

export const FilterBar: React.FC<FilterBarProps> = ({
  filters,
  minDateBound,
  maxDateBound,
  availableBroadGenres,
  onChange,
  onReset,
  onRefresh,
  refreshing = false,
}) => {
  const toggleMedia = (m: string) => {
    const exists = filters.mediaTypes.includes(m);
    const next = exists
      ? filters.mediaTypes.filter((x) => x !== m)
      : [...filters.mediaTypes, m];
    onChange({ ...filters, mediaTypes: next.length ? next : ["music"] });
  };

  return (
    <header className="filter-bar">
      <div className="filter-group" style={{ color: "var(--text-primary)", fontWeight: 600 }}>
        <SlidersHorizontal size={14} color="#1ed760" />
      </div>

      <div className="filter-group">
        <label>From</label>
        <input
          type="date"
          className="input mono"
          value={filters.startDate}
          min={minDateBound}
          max={maxDateBound}
          onChange={(e) => onChange({ ...filters, startDate: e.target.value })}
        />
      </div>

      <div className="filter-group">
        <label>To</label>
        <input
          type="date"
          className="input mono"
          value={filters.endDate}
          min={minDateBound}
          max={maxDateBound}
          onChange={(e) => onChange({ ...filters, endDate: e.target.value })}
        />
      </div>

      <div className="filter-group">
        <Tooltip
          placement="bottom"
          content="Exclude plays shorter than this duration. Default 30s mirrors Spotify's stream count threshold and filters out accidental clicks."
        >
          <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
            <label>Min Play</label>
            <input
              type="range"
              min={0}
              max={180}
              step={10}
              value={filters.minSeconds}
              style={{ width: 82 }}
              onChange={(e) => onChange({ ...filters, minSeconds: Number(e.target.value) })}
            />
            <span className="mono" style={{ minWidth: 32, color: "var(--text-primary)" }}>
              {filters.minSeconds}s
            </span>
          </div>
        </Tooltip>
      </div>

      <div className="filter-group">
        <Tooltip
          placement="bottom"
          content="Include streams flagged as skipped by Spotify. Note: Skip Rate KPIs and Skip Leaderboards always inspect all attempts regardless of this toggle."
        >
          <label style={{ display: "flex", alignItems: "center", gap: 5, cursor: "pointer", textTransform: "none", fontSize: 12, color: "var(--text-secondary)" }}>
            <input
              type="checkbox"
              checked={filters.includeSkipped}
              onChange={(e) => onChange({ ...filters, includeSkipped: e.target.checked })}
            />
            Include skipped
          </label>
        </Tooltip>
      </div>

      <div className="filter-group">
        <Tooltip
          placement="bottom"
          content="Filter by playback intent: Intentional excludes shuffled plays (keeping albums, queues & deliberate picks); Shuffle shows shuffled plays only."
        >
          <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
            <label>Mode</label>
            <select
              className="select"
              value={filters.shuffleMode}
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

      <div className="filter-group">
        <Tooltip
          placement="bottom"
          content="Filter the dashboard to artists mapped to a specific broad genre. Requires metadata enrichment for full coverage."
        >
          <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
            <label>Genre</label>
            <select
              className="select"
              value={filters.broadGenre}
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

      <div className="filter-group">
        <Tooltip
          placement="bottom"
          content="Toggle which Spotify media categories are included in analytics (multi-select; at least one remains active)."
        >
          <div className="seg-control">
            {(["music", "podcast", "audiobook", "video"] as const).map((m) => (
              <button
                key={m}
                className={`seg-btn ${filters.mediaTypes.includes(m) ? "active" : ""}`}
                onClick={() => toggleMedia(m)}
                style={{ textTransform: "capitalize" }}
              >
                {m}
              </button>
            ))}
          </div>
        </Tooltip>
      </div>

      <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 6 }}>
        <Tooltip placement="bottom" content="Clear cached analytics and recalculate fresh from SQLite.">
          <button
            className="btn"
            onClick={onRefresh}
            disabled={refreshing}
            style={{ padding: "6px 9px" }}
          >
            <RefreshCw size={13} className={refreshing ? "spin-icon" : undefined} />
            {refreshing ? "Refreshing..." : "Refresh"}
          </button>
        </Tooltip>
        <Tooltip placement="bottom" content="Reset all global filters back to the active dataset's defaults.">
          <button className="btn" onClick={onReset} style={{ padding: "6px 9px" }}>
            <RotateCcw size={13} />
            Reset
          </button>
        </Tooltip>
      </div>
    </header>
  );
};
