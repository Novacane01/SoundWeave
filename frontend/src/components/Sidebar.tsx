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

interface SidebarProps {
  activeTab: TabId;
  onSelectTab: (tab: TabId) => void;
  datasets: Dataset[];
  activeDatasetId: number | null;
  onSelectDataset: (id: number) => void;
  enrichment: EnrichmentStatus | null;
  spotifyStatus: SpotifyConnectionStatus | null;
}

const NAV_GROUPS: {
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

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  onSelectTab,
  datasets,
  activeDatasetId,
  onSelectDataset,
  enrichment,
  spotifyStatus,
}) => {
  const activeDs = datasets.find((d) => d.id === activeDatasetId);
  const spAccount = spotifyStatus?.account || null;

  return (
    <aside className="sidebar">
      <div className="brand">
        <div className="brand-mark">
          <Radio size={18} strokeWidth={2.4} />
        </div>
        <div>
          <div className="brand-title">SoundWeave</div>
          <div className="brand-sub">Spotify Analytics Studio</div>
        </div>
      </div>

      <div>
        <div className="nav-section-label">Dataset Profile</div>
        <select
          className="select"
          style={{ width: "100%", marginTop: 4 }}
          value={activeDatasetId ?? ""}
          disabled={datasets.length === 0}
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
          <div className="sidebar-dataset-meta" style={{ fontSize: 11, color: "var(--text-muted)", padding: "6px 4px 0" }}>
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
            <nav className="nav-list">
              {group.items.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    className={`nav-item ${activeTab === item.id ? "active" : ""}`}
                    onClick={() => onSelectTab(item.id)}
                  >
                    <Icon size={16} />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </div>
        ))}
      </div>

      <div className="sidebar-footer">
        <div
          className="sidebar-footer-card"
          onClick={() => onSelectTab("datasets")}
          style={{
            background: spAccount ? "rgba(30,215,96,0.07)" : "rgba(255,255,255,0.03)",
            border: spAccount ? "1px solid rgba(30,215,96,0.28)" : "1px solid var(--border-subtle)",
          }}
        >
          {spAccount ? (
            <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
              {spAccount.avatar_url ? (
                <img
                  src={spAccount.avatar_url}
                  alt={spAccount.display_name}
                  style={{
                    width: 28,
                    height: 28,
                    borderRadius: "50%",
                    objectFit: "cover",
                    border: "1px solid rgba(30,215,96,0.5)",
                    flexShrink: 0,
                  }}
                />
              ) : (
                <div
                  style={{
                    width: 28,
                    height: 28,
                    borderRadius: "50%",
                    background: "linear-gradient(135deg, #1ed760, #0ea5e9)",
                    color: "#06100a",
                    display: "grid",
                    placeItems: "center",
                    fontWeight: 700,
                    fontSize: 12,
                    flexShrink: 0,
                  }}
                >
                  {spAccount.display_name.slice(0, 1).toUpperCase()}
                </div>
              )}
              <div style={{ minWidth: 0, flex: 1 }}>
                <div
                  style={{
                    fontSize: 12,
                    fontWeight: 600,
                    color: "var(--text-primary)",
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                  }}
                >
                  {spAccount.display_name}
                </div>
                <div style={{ fontSize: 10.5, color: "var(--accent-emerald)", display: "flex", alignItems: "center", gap: 5 }}>
                  <span
                    style={{
                      width: 6,
                      height: 6,
                      borderRadius: "50%",
                      background: "#1ed760",
                      display: "inline-block",
                    }}
                  />
                  Spotify Connected
                </div>
              </div>
            </div>
          ) : (
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 11.5 }}>
              <span style={{ display: "flex", alignItems: "center", gap: 6, color: "var(--text-secondary)" }}>
                <Link2 size={13} color="#1ed760" />
                Connect Spotify
              </span>
              <span style={{ fontSize: 10.5, color: "var(--text-muted)" }}>OAuth</span>
            </div>
          )}
        </div>

        {enrichment && (
          <div
            className="sidebar-footer-card"
            onClick={() => onSelectTab("datasets")}
            style={{
              background: "rgba(255,255,255,0.03)",
              border: "1px solid var(--border-subtle)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 11.5 }}>
              <span style={{ display: "flex", alignItems: "center", gap: 6, color: "var(--text-secondary)" }}>
                <Sparkles size={13} color={enrichment.running ? "#1ed760" : "#38bdf8"} />
                {enrichment.running ? "Enriching..." : "Metadata Cache"}
              </span>
              <span className="mono" style={{ fontSize: 11, color: "var(--accent-emerald)" }}>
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
                <div style={{ fontSize: 10.5, color: "var(--text-muted)", marginTop: 4, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                  {enrichment.message}
                </div>
              </div>
            ) : (
              <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 4 }}>
                {enrichment.cache.tagged_artists.toLocaleString()} / {enrichment.cache.total_artists.toLocaleString()} artists tagged
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
