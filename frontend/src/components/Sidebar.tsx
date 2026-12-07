import React from "react";
import {
  Activity,
  BarChart3,
  ChevronDown,
  ChevronRight,
  Clock,
  Compass,
  Database,
  Flame,
  HelpCircle,
  Home,
  Link2,
  LogOut,
  Network,
  Search,
  Sparkles,
  User,
  type LucideIcon,
} from "lucide-react";
import type { Dataset, EnrichmentStatus, HostedUser, SpotifyConnectionStatus } from "../types";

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
  hostedUser?: HostedUser | null;
  onSignOut?: () => void;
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
  hostedUser,
  onSignOut,
  idPrefix = "sidebar",
}) => {
  const activeDs = datasets.find((d) => d.id === activeDatasetId);
  const spAccount = spotifyStatus?.account || null;
  const selectId = `${idPrefix}-dataset-select`;
  const isMac =
    typeof navigator !== "undefined" && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);
  const shortcutLabel = isMac ? "⌘K" : "Ctrl K";
  const enrichPct =
    enrichment && enrichment.total > 0
      ? Math.min(100, Math.round((enrichment.processed / enrichment.total) * 100))
      : 0;

  return (
    <>
      <div className="brand">
        <button
          type="button"
          className="brand-home-btn"
          onClick={() => onSelectTab("home")}
          aria-label="SoundWeave — go to Home / Recent"
          title="SoundWeave — Home / Recent"
        >
          <img
            src="/logo-lockup.png"
            alt="SoundWeave"
            className="brand-lockup-img"
            width={640}
            height={414}
            decoding="async"
          />
        </button>
      </div>

      <div className="sidebar-controls">
        <button
          type="button"
          className="sidebar-jump-btn"
          onClick={onOpenCommandPalette}
          aria-label={`Open Command Palette (${shortcutLabel})`}
        >
          <span className="sidebar-jump-left">
            <Search size={13} strokeWidth={2} aria-hidden="true" />
            <span>Command Palette…</span>
          </span>
          <kbd className="cmd-kbd mono">{shortcutLabel}</kbd>
        </button>

        <div className="sidebar-profile">
          {datasets.length === 0 ? (
            <button
              type="button"
              className="sidebar-profile-strip is-empty"
              onClick={() => onSelectTab("datasets")}
              title="Import your Spotify Extended Streaming History in Datasets & Spotify"
            >
              <span className="sidebar-profile-head">
                <span className="sidebar-profile-name">No dataset loaded</span>
                <ChevronRight size={13} className="sidebar-profile-chevron" aria-hidden="true" />
              </span>
              <span className="sidebar-profile-meta">Import in Datasets &amp; Spotify</span>
            </button>
          ) : datasets.length === 1 && activeDs ? (
            <button
              type="button"
              className="sidebar-profile-strip"
              onClick={() => onSelectTab("datasets")}
              title={`${activeDs.name} (${activeDs.total_rows.toLocaleString()} streams) — Manage in Datasets & Spotify`}
            >
              <span className="sidebar-profile-head">
                <span className="sidebar-profile-name clamp-1">{activeDs.name}</span>
                <ChevronRight size={13} className="sidebar-profile-chevron" aria-hidden="true" />
              </span>
              <span className="sidebar-profile-meta">
                <span className="mono">{activeDs.total_rows.toLocaleString()}</span> streams ·{" "}
                <span className="mono">
                  {activeDs.min_ts?.slice(0, 4)}–{activeDs.max_ts?.slice(0, 4)}
                </span>
              </span>
            </button>
          ) : (
            <div className="sidebar-profile-picker">
              <div className="sidebar-profile-select-wrap">
                <select
                  id={selectId}
                  className="sidebar-profile-select"
                  aria-label="Dataset profile"
                  value={activeDatasetId ?? ""}
                  title={activeDs?.name ?? "Select dataset profile"}
                  onChange={(e) => {
                    if (e.target.value) onSelectDataset(Number(e.target.value));
                  }}
                >
                  {datasets.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
                <ChevronDown size={13} className="sidebar-profile-chevron" aria-hidden="true" />
              </div>
              {activeDs && (
                <div
                  className="sidebar-profile-meta"
                  title={`${activeDs.name} (${activeDs.total_rows.toLocaleString()} streams)`}
                >
                  <span className="mono">{activeDs.total_rows.toLocaleString()}</span> streams ·{" "}
                  <span className="mono">
                    {activeDs.min_ts?.slice(0, 4)}–{activeDs.max_ts?.slice(0, 4)}
                  </span>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="sidebar-nav-scroll">
        {NAV_GROUPS.map((group) => (
          <div key={group.label} className="nav-group">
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
                      <Icon size={15} strokeWidth={isActive ? 2.1 : 1.75} aria-hidden="true" />
                      <span>{item.label}</span>
                    </span>
                  </button>
                );
              })}
            </nav>
          </div>
        ))}
      </div>

      <div className="sidebar-footer">
        <div className="sidebar-status-dock">
          <button
            type="button"
            className="sidebar-status-row"
            onClick={() => onSelectTab("datasets")}
            title={
              spAccount
                ? `${spAccount.display_name} — Spotify Connected`
                : "Connect Spotify in Datasets & Spotify"
            }
          >
            {spAccount ? (
              <span className="sidebar-spotify-row">
                {spAccount.avatar_url ? (
                  <img
                    src={spAccount.avatar_url}
                    alt=""
                    aria-hidden="true"
                    className="sidebar-avatar"
                  />
                ) : (
                  <span className="sidebar-avatar-fallback" aria-hidden="true">
                    {spAccount.display_name.slice(0, 1).toUpperCase()}
                  </span>
                )}
                <span className="sidebar-spotify-name clamp-1">{spAccount.display_name}</span>
                <span className="sidebar-live-badge" aria-label="Spotify Connected">
                  <span className="sidebar-live-dot" aria-hidden="true" />
                  Live
                </span>
              </span>
            ) : (
              <span className="sidebar-connect-row">
                <span className="sidebar-connect-label">
                  <Link2 size={13} color="var(--accent)" aria-hidden="true" />
                  Connect Spotify
                </span>
                <span className="sidebar-status-hint mono">OAuth</span>
              </span>
            )}
          </button>

          {enrichment && (
            <button
              type="button"
              className="sidebar-status-row sidebar-enrichment-row"
              onClick={() => onSelectTab("datasets")}
              title={
                enrichment.running
                  ? enrichment.message
                  : `${enrichment.cache.tagged_artists.toLocaleString()} of ${enrichment.cache.total_artists.toLocaleString()} artists tagged`
              }
            >
              {enrichment.running && enrichment.total > 0 ? (
                <div className="sidebar-enrich-progress">
                  <div className="sidebar-enrich-head">
                    <span className="sidebar-enrich-label is-running">
                      <Sparkles size={12} aria-hidden="true" />
                      Tagging artists…
                    </span>
                    <span className="mono sidebar-enrich-pct">{enrichPct}%</span>
                  </div>
                  <div className="progress-track">
                    <div className="progress-fill" style={{ width: `${enrichPct}%` }} />
                  </div>
                  <div className="clamp-1 sidebar-enrich-msg">{enrichment.message}</div>
                </div>
              ) : (
                <span className="sidebar-enrich-idle">
                  <Sparkles size={12} className="sidebar-enrich-icon" aria-hidden="true" />
                  <span>
                    <span className="mono">{enrichment.cache.tagged_artists.toLocaleString()}</span> /{" "}
                    <span className="mono">{enrichment.cache.total_artists.toLocaleString()}</span> artists tagged
                  </span>
                </span>
              )}
            </button>
          )}

          {hostedUser && onSignOut && (
            <div className="sidebar-user-row">
              <span className="sidebar-user-ident clamp-1" title={`Signed in as ${hostedUser.display_name} (@${hostedUser.username})`}>
                <User size={12} aria-hidden="true" />
                <span className="clamp-1">{hostedUser.display_name}</span>
              </span>
              <button
                type="button"
                className="sidebar-signout-btn"
                onClick={onSignOut}
                title="Sign out of Hosted Mode"
              >
                <LogOut size={12} aria-hidden="true" />
                Sign out
              </button>
            </div>
          )}
        </div>
      </div>
    </>
  );
};

export const Sidebar: React.FC<SidebarProps> = (props) => (
  <aside className="sidebar" aria-label="Primary sidebar">
    <SidebarContent {...props} idPrefix="sidebar" />
  </aside>
);
