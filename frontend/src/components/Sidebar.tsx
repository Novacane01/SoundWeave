import React from "react";
import {
  Activity,
  BarChart3,
  Clock,
  Compass,
  Database,
  Flame,
  HelpCircle,
  Home,
  Link2,
  Network,
  Radio,
  Search,
  Sparkles,
  type LucideIcon,
} from "lucide-react";
import type { Dataset, EnrichmentStatus, SpotifyConnectionStatus } from "../types";

export type TabId =
  | "home"
  | "recommendations"
  | "time_machine"
  | "overview"
  | "genres"
  | "graph"
  | "habits"
  | "datasets"
  | "help";

export interface SidebarProps {
  activeTab: TabId;
  onSelectTab: (tab: TabId) => void;
  onOpenCommandPalette: () => void;
  datasets: Dataset[];
  activeDatasetId: number | null;
  onSelectDataset: (id: number) => void;
  enrichment: EnrichmentStatus | null;
  spotifyStatus: SpotifyConnectionStatus | null;
  idPrefix?: string;
}

export const NAV_GROUPS: {
  label: string;
  items: { id: TabId; label: string; icon: LucideIcon }[];
}[] = [
  {
    label: "Listening",
    items: [
      { id: "home", label: "Home / Recent", icon: Home },
      { id: "recommendations", label: "Recommendations", icon: Compass },
      { id: "time_machine", label: "Time Machine", icon: Clock },
    ],
  },
  {
    label: "Analytics",
    items: [
      { id: "overview", label: "Rankings & Stats", icon: BarChart3 },
      { id: "genres", label: "Genre Evolution", icon: Activity },
      { id: "graph", label: "Relationship Graph Lab", icon: Network },
      { id: "habits", label: "Habits & Behavior", icon: Flame },
    ],
  },
  {
    label: "Workspace",
    items: [
      { id: "datasets", label: "Datasets & Spotify", icon: Database },
      { id: "help", label: "Help Me", icon: HelpCircle },
    ],
  },
];

export const SidebarContent: React.FC<SidebarProps> = ({
  activeTab,
  onSelectTab,
  onOpenCommandPalette,
  datasets,
  activeDatasetId,
  onSelectDataset,
  enrichment,
  spotifyStatus,
  idPrefix = "sidebar",
}) => {
  const activeDs = datasets.find((d) => d.id === activeDatasetId);
  const spAccount = spotifyStatus?.account || null;
  const selectId = `${idPrefix}-dataset-select`;
  const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);
  const shortcutLabel = isMac ? "⌘K" : "Ctrl K";

  return (
    <>
      <div className="brand">
        <div className="brand-left">
          <div className="brand-mark" aria-hidden="true">
            <Radio size={16} strokeWidth={2.2} />
          </div>
          <div style={{ minWidth: 0 }}>
            <div className="brand-title">SoundWeave</div>
            <div className="brand-sub">Listening Studio</div>
          </div>
        </div>
        {spAccount && (
          <span className="mono" style={{ fontSize: "0.68rem", color: "var(--accent)", fontWeight: 600 }}>
            LIVE
          </span>
        )}
      </div>

      <button
        type="button"
        className="sidebar-jump-btn"
        onClick={onOpenCommandPalette}
        aria-label={`Open Command Palette (${shortcutLabel})`}
        title={`Open Command Palette (${shortcutLabel})`}
      >
        <span className="sidebar-jump-left">
          <Search size={14} aria-hidden="true" />
          <span>Quick jump…</span>
        </span>
        <kbd className="cmd-kbd mono">{shortcutLabel}</kbd>
      </button>

      <div>
        <label htmlFor={selectId} className="nav-section-label">
          Dataset Profile
        </label>
        <select
          id={selectId}
          className="select"
          style={{ width: "100%", marginTop: 4 }}
          value={activeDatasetId ?? ""}
          disabled={datasets.length === 0}
          title={activeDs?.name ?? "No dataset loaded"}
          onChange={(e) => {
            if (e.target.value) onSelectDataset(Number(e.target.value));
          }}
        >
          {datasets.length === 0 ? (
            <option value="">No dataset loaded</option>
          ) : (
            datasets.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))
          )}
        </select>
        {activeDs && (
          <div
            className="sidebar-dataset-meta"
            style={{ fontSize: "0.72rem", color: "var(--ink-muted)", padding: "6px 4px 0" }}
            title={`${activeDs.name} (${activeDs.total_rows.toLocaleString()} streams)`}
          >
            <span className="mono">{activeDs.total_rows.toLocaleString()}</span> streams ·{" "}
            <span className="mono">
              {activeDs.min_ts?.slice(0, 4)}–{activeDs.max_ts?.slice(0, 4)}
            </span>
          </div>
        )}
      </div>

      <div className="sidebar-nav-scroll">
        {NAV_GROUPS.map((group) => (
          <div key={group.label}>
            <div className="nav-section-label">{group.label}</div>
            <nav className="nav-list" aria-label={group.label}>
              {group.items.map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`nav-item ${isActive ? "active" : ""}`}
                    aria-current={isActive ? "page" : undefined}
                    onClick={() => onSelectTab(item.id)}
                  >
                    <span className="nav-item-main">
                      <Icon size={15} aria-hidden="true" />
                      <span>{item.label}</span>
                    </span>
                    {isActive && (
                      <span
                        aria-hidden="true"
                        style={{
                          width: 6,
                          height: 6,
                          borderRadius: "50%",
                          background: "var(--accent)",
                          flexShrink: 0,
                        }}
                      />
                    )}
                  </button>
                );
              })}
            </nav>
          </div>
        ))}
      </div>

      <div className="sidebar-footer">
        <button
          type="button"
          className={`sidebar-footer-card ${spAccount ? "connected" : ""}`}
          onClick={() => onSelectTab("datasets")}
          title={spAccount ? `${spAccount.display_name} — Spotify Connected` : "Connect Spotify in Datasets & Spotify"}
        >
          {spAccount ? (
            <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
              {spAccount.avatar_url ? (
                <img
                  src={spAccount.avatar_url}
                  alt=""
                  aria-hidden="true"
                  style={{
                    width: 28,
                    height: 28,
                    borderRadius: "50%",
                    objectFit: "cover",
                    outline: "1px solid oklch(1 0 0 / 0.14)",
                    outlineOffset: "-1px",
                    flexShrink: 0,
                  }}
                />
              ) : (
                <div
                  aria-hidden="true"
                  style={{
                    width: 28,
                    height: 28,
                    borderRadius: "50%",
                    background: "var(--accent)",
                    color: "var(--accent-ink)",
                    display: "grid",
                    placeItems: "center",
                    fontWeight: 700,
                    fontSize: "0.75rem",
                    flexShrink: 0,
                  }}
                >
                  {spAccount.display_name.slice(0, 1).toUpperCase()}
                </div>
              )}
              <div style={{ minWidth: 0, flex: 1 }}>
                <div className="clamp-1" style={{ fontSize: "0.78rem", fontWeight: 600, color: "var(--ink-primary)" }}>
                  {spAccount.display_name}
                </div>
                <div
                  style={{
                    fontSize: "0.7rem",
                    color: "var(--accent)",
                    display: "flex",
                    alignItems: "center",
                    gap: 5,
                  }}
                >
                  <span
                    aria-hidden="true"
                    style={{
                      width: 6,
                      height: 6,
                      borderRadius: "50%",
                      background: "var(--accent)",
                      display: "inline-block",
                    }}
                  />
                  Spotify Connected
                </div>
              </div>
            </div>
          ) : (
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: "0.76rem" }}>
              <span style={{ display: "flex", alignItems: "center", gap: 6, color: "var(--ink-secondary)" }}>
                <Link2 size={13} color="var(--accent)" aria-hidden="true" />
                Connect Spotify
              </span>
              <span style={{ fontSize: "0.7rem", color: "var(--ink-muted)" }}>OAuth</span>
            </div>
          )}
        </button>

        {enrichment && (
          <button
            type="button"
            className="sidebar-footer-card"
            onClick={() => onSelectTab("datasets")}
            title={
              enrichment.running
                ? enrichment.message
                : `${enrichment.cache.tagged_artists.toLocaleString()} of ${enrichment.cache.total_artists.toLocaleString()} artists tagged`
            }
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: "0.76rem" }}>
              <span style={{ display: "flex", alignItems: "center", gap: 6, color: "var(--ink-secondary)" }}>
                <Sparkles
                  size={13}
                  color={enrichment.running ? "var(--accent)" : "var(--accent-cyan)"}
                  aria-hidden="true"
                />
                {enrichment.running ? "Enriching…" : "Metadata Cache"}
              </span>
              <span className="mono" style={{ fontSize: "0.72rem", color: "var(--accent)" }}>
                {enrichment.cache.tagged_artists.toLocaleString()}
              </span>
            </div>
            {enrichment.running && enrichment.total > 0 ? (
              <div style={{ marginTop: 7 }}>
                <div className="progress-track">
                  <div
                    className="progress-fill"
                    style={{ width: `${Math.min(100, Math.round((enrichment.processed / enrichment.total) * 100))}%` }}
                  />
                </div>
                <div className="clamp-1" style={{ fontSize: "0.7rem", color: "var(--ink-muted)", marginTop: 4 }}>
                  {enrichment.message}
                </div>
              </div>
            ) : (
              <div style={{ fontSize: "0.7rem", color: "var(--ink-muted)", marginTop: 4 }}>
                <span className="mono">{enrichment.cache.tagged_artists.toLocaleString()}</span> /{" "}
                <span className="mono">{enrichment.cache.total_artists.toLocaleString()}</span> artists tagged
              </div>
            )}
          </button>
        )}
      </div>
    </>
  );
};

export const Sidebar: React.FC<SidebarProps> = (props) => (
  <aside className="sidebar" aria-label="Primary sidebar">
    <SidebarContent {...props} idPrefix="sidebar" />
  </aside>
);
