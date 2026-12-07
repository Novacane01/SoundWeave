import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Dialog } from "@base-ui/react/dialog";
import {
  Activity,
  BarChart3,
  Clock,
  Compass,
  Database,
  Disc3,
  Flame,
  HelpCircle,
  Home,
  Music2,
  Network,
  RefreshCw,
  RotateCcw,
  Search,
  Shuffle,
  SlidersHorizontal,
  Sparkles,
  Tag,
  User,
  type LucideIcon,
} from "lucide-react";
import { api } from "../api";
import { ArtworkImg } from "./ArtworkImg";
import type {
  Dataset,
  EntitySearchApiResponse,
  GlobalFilters,
  ScopeMode,
  SpotifyConnectionStatus,
  SpotifyLiveOverview,
} from "../types";
import type { SelectedEntity } from "./EntityDrawer";
import { NAV_GROUPS, type TabId } from "./Sidebar";
import {
  buildPaletteSections,
  EMPTY_SEARCH_BUCKETS,
  filterLiveEntities,
  mergeEntitySearchResults,
  type PaletteActionDef,
  type PaletteCategoryFilter,
  type PaletteItem,
  type PaletteViewDef,
} from "./commandPaletteModel";

const VIEW_KEYWORDS: Record<TabId, string[]> = {
  home: ["recent", "now playing", "jump back in", "listening"],
  recommendations: ["discover", "crate", "saved", "suggestions"],
  time_machine: ["era", "carousel", "timeline", "journey"],
  overview: ["rankings", "stats", "top", "kpi", "uniqueness"],
  genres: ["taxonomy", "evolution", "stacked"],
  graph: ["transitions", "network", "clusters", "focus", "nodes"],
  habits: ["heatmap", "skips", "shuffle", "behavior", "binge"],
  datasets: ["spotify", "import", "upload", "enrichment", "oauth", "cache"],
  help: ["guide", "docs", "glossary", "faq"],
};

const TAB_ICONS: Record<TabId, LucideIcon> = {
  home: Home,
  recommendations: Compass,
  time_machine: Clock,
  overview: BarChart3,
  genres: Activity,
  graph: Network,
  habits: Flame,
  datasets: Database,
  help: HelpCircle,
};

const CATEGORY_CHIPS: { id: PaletteCategoryFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "artist", label: "Artists" },
  { id: "track", label: "Tracks" },
  { id: "album", label: "Albums" },
  { id: "genre", label: "Genres" },
];

export interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  activeTab: TabId;
  onSelectTab: (tab: TabId) => void;
  onInspectEntity: (entity: SelectedEntity) => void;
  datasets: Dataset[];
  activeDatasetId: number | null;
  onSelectDataset: (id: number) => void;
  filters: GlobalFilters | null;
  scopeMode: ScopeMode;
  spotifyStatus: SpotifyConnectionStatus | null;
  onSwitchScope: (next: ScopeMode) => void;
  onResetFilters: () => void;
  onRefreshData: () => void;
  onToggleShuffleMode: (mode: "all" | "intentional_only" | "shuffle_only") => void;
  onToggleIncludeSkipped: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  onOpenChange,
  activeTab,
  onSelectTab,
  onInspectEntity,
  datasets,
  activeDatasetId,
  onSelectDataset,
  filters,
  scopeMode,
  spotifyStatus,
  onSwitchScope,
  onResetFilters,
  onRefreshData,
  onToggleShuffleMode,
  onToggleIncludeSkipped,
}) => {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<PaletteCategoryFilter>("all");
  const [activeIndex, setActiveIndex] = useState(0);
  const [exportSearch, setExportSearch] = useState<EntitySearchApiResponse | null>(null);
  const [searching, setSearching] = useState(false);
  const [liveOverview, setLiveOverview] = useState<SpotifyLiveOverview | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const hasDataset = Boolean(activeDatasetId);
  const isSpotifyConnected = Boolean(spotifyStatus?.connected);
  const isLiveScope = isSpotifyConnected && (scopeMode === "last12m" || !hasDataset);
  const canUseAnalyticsTabs = hasDataset || isSpotifyConnected;

  // Reset transient state on close and focus immediately on open (zero animation)
  useEffect(() => {
    if (!open) {
      setQuery("");
      setCategory("all");
      setActiveIndex(0);
      setExportSearch(null);
      setSearching(false);
      return;
    }
    const frame = requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [open]);

  // Lazily warm Live Spotify snapshot when opening in Live scope
  useEffect(() => {
    if (!open || !isLiveScope || liveOverview) return;
    let active = true;
    api
      .getSpotifyLiveOverview("long_term", activeDatasetId ?? undefined)
      .then((res) => {
        if (active) setLiveOverview(res);
      })
      .catch(() => {
        // Fallback to Static Export search silently
      });
    return () => {
      active = false;
    };
  }, [open, isLiveScope, liveOverview, activeDatasetId]);

  // Debounced backend entity search across all dates in active Static Export
  useEffect(() => {
    const trimmed = query.trim();
    if (!open || !hasDataset || !activeDatasetId || trimmed.length === 0) {
      setExportSearch(null);
      setSearching(false);
      return;
    }

    const controller = new AbortController();
    setSearching(true);
    const timer = setTimeout(() => {
      api
        .searchEntities(activeDatasetId, trimmed, {
          entityType: category === "all" ? "all" : category,
          limit: category === "all" ? 5 : 12,
          signal: controller.signal,
        })
        .then((res) => {
          if (!controller.signal.aborted) {
            setExportSearch(res);
            setSearching(false);
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setSearching(false);
          }
        });
    }, 100);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [open, hasDataset, activeDatasetId, query, category]);

  const viewDefs = useMemo<PaletteViewDef[]>(() => {
    const out: PaletteViewDef[] = [];
    for (const g of NAV_GROUPS) {
      for (const item of g.items) {
        if (!canUseAnalyticsTabs && item.id !== "datasets" && item.id !== "help") continue;
        out.push({
          id: item.id,
          label: item.label,
          group: g.label,
          keywords: VIEW_KEYWORDS[item.id],
          active: activeTab === item.id,
        });
      }
    }
    return out;
  }, [activeTab, canUseAnalyticsTabs]);

  const actionDefs = useMemo<PaletteActionDef[]>(() => {
    const actions: PaletteActionDef[] = [];

    if (hasDataset) {
      if (scopeMode !== "export") {
        actions.push({
          id: "scope-export",
          label: "Switch to All-Time Export",
          subtitle: "Use full Static Export across Analytics & Listening views",
          keywords: ["scope", "static", "all time", "export"],
          badge: "Scope",
        });
      }
      if (scopeMode !== "last12m") {
        actions.push({
          id: "scope-last12m",
          label: "Switch to Last 12 Months",
          subtitle: spotifyStatus?.connected
            ? "Use Live Spotify snapshot across Analytics & Listening views"
            : "Focus Analytics on the last 12 months",
          keywords: ["scope", "live", "spotify", "12m", "recent"],
          badge: "Scope",
        });
      }

      actions.push({
        id: "reset-filters",
        label: "Reset global filters",
        subtitle: "Restore full dataset date bounds and default filter settings",
        keywords: ["clear", "dates", "filters", "default"],
        badge: "Filters",
      });

      actions.push({
        id: "refresh-data",
        label: "Refresh data",
        subtitle: "Clear cached analytics and reload active views",
        keywords: ["reload", "cache", "sync"],
        badge: "Data",
      });

      if (filters) {
        actions.push({
          id: "toggle-intentional",
          label:
            filters.shuffleMode === "intentional_only"
              ? "Filter: All Plays (clear Intentional Only)"
              : "Filter: Intentional Plays Only",
          subtitle:
            filters.shuffleMode === "intentional_only"
              ? "Currently excluding shuffle plays globally"
              : "Exclude shuffled plays across Analytics views",
          keywords: ["shuffle", "mode", "intentional", "filter"],
          badge: filters.shuffleMode === "intentional_only" ? "Active" : "Filter",
        });

        actions.push({
          id: "toggle-shuffle-only",
          label:
            filters.shuffleMode === "shuffle_only"
              ? "Filter: All Plays (clear Shuffle Only)"
              : "Filter: Shuffle Plays Only",
          subtitle:
            filters.shuffleMode === "shuffle_only"
              ? "Currently showing shuffled plays only"
              : "Show shuffled plays only across Analytics views",
          keywords: ["shuffle", "mode", "filter"],
          badge: filters.shuffleMode === "shuffle_only" ? "Active" : "Filter",
        });

        actions.push({
          id: "toggle-skipped",
          label: filters.includeSkipped ? "Exclude skipped plays" : "Include skipped plays",
          subtitle: filters.includeSkipped
            ? "Currently counting skipped plays in analytics"
            : "Include short/skipped plays in analytics",
          keywords: ["skip", "skips", "filter"],
          badge: filters.includeSkipped ? "On" : "Off",
        });
      }

      if (datasets.length > 1) {
        for (const ds of datasets) {
          if (ds.id === activeDatasetId) continue;
          actions.push({
            id: `dataset:${ds.id}`,
            label: `Switch dataset: ${ds.name}`,
            subtitle: `${ds.total_rows.toLocaleString()} streams · ${ds.min_ts?.slice(0, 4) ?? ""}–${ds.max_ts?.slice(0, 4) ?? ""}`,
            keywords: ["dataset", "profile", "export", ds.name],
            badge: "Dataset",
          });
        }
      }
    } else {
      actions.push({
        id: "refresh-data",
        label: "Refresh data",
        subtitle: "Reload datasets and Spotify status",
        keywords: ["reload", "cache"],
        badge: "Data",
      });
    }

    return actions;
  }, [hasDataset, scopeMode, spotifyStatus?.connected, filters, datasets, activeDatasetId]);

  const mergedEntities = useMemo(() => {
    const trimmed = query.trim();
    if (!trimmed) return EMPTY_SEARCH_BUCKETS;
    const perLimit = category === "all" ? 5 : 12;
    const liveMatches = isLiveScope ? filterLiveEntities(liveOverview, trimmed, perLimit) : EMPTY_SEARCH_BUCKETS;
    return mergeEntitySearchResults(liveMatches, exportSearch, perLimit);
  }, [query, category, isLiveScope, liveOverview, exportSearch]);

  const sections = useMemo(
    () =>
      buildPaletteSections({
        query,
        category,
        views: viewDefs,
        actions: actionDefs,
        entities: mergedEntities,
      }),
    [query, category, viewDefs, actionDefs, mergedEntities]
  );

  const flatItems = useMemo<PaletteItem[]>(() => {
    const list: PaletteItem[] = [];
    for (const section of sections) {
      for (const item of section.items) {
        list.push(item);
      }
    }
    return list;
  }, [sections]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, category, flatItems.length]);

  // Keep active keyboard-selected row scrolled into view
  useEffect(() => {
    if (!open || !listRef.current) return;
    const activeEl = listRef.current.querySelector<HTMLElement>(`[data-palette-idx="${activeIndex}"]`);
    if (activeEl) {
      activeEl.scrollIntoView({ block: "nearest" });
    }
  }, [activeIndex, open]);

  const executeItem = useCallback(
    (item: PaletteItem) => {
      onOpenChange(false);
      if (item.kind === "view") {
        onSelectTab(item.tabId as TabId);
        return;
      }
      if (item.kind === "entity") {
        onInspectEntity({
          type: item.entity.type,
          key: item.entity.key,
          liveOnly: item.entity.liveOnly,
          liveFallback: item.entity.liveFallback,
        });
        return;
      }
      const id = item.actionId;
      if (id === "scope-export") {
        onSwitchScope("export");
      } else if (id === "scope-last12m") {
        onSwitchScope("last12m");
      } else if (id === "reset-filters") {
        onResetFilters();
      } else if (id === "refresh-data") {
        onRefreshData();
      } else if (id === "toggle-intentional") {
        onToggleShuffleMode(filters?.shuffleMode === "intentional_only" ? "all" : "intentional_only");
      } else if (id === "toggle-shuffle-only") {
        onToggleShuffleMode(filters?.shuffleMode === "shuffle_only" ? "all" : "shuffle_only");
      } else if (id === "toggle-skipped") {
        onToggleIncludeSkipped();
      } else if (id.startsWith("dataset:")) {
        const dsId = Number(id.slice("dataset:".length));
        if (Number.isFinite(dsId)) onSelectDataset(dsId);
      }
    },
    [
      onOpenChange,
      onSelectTab,
      onInspectEntity,
      onSwitchScope,
      onResetFilters,
      onRefreshData,
      onToggleShuffleMode,
      onToggleIncludeSkipped,
      onSelectDataset,
      filters?.shuffleMode,
    ]
  );

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (flatItems.length > 0) {
        setActiveIndex((idx) => (idx + 1) % flatItems.length);
      }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (flatItems.length > 0) {
        setActiveIndex((idx) => (idx - 1 + flatItems.length) % flatItems.length);
      }
    } else if (e.key === "Enter") {
      e.preventDefault();
      const target = flatItems[activeIndex];
      if (target) executeItem(target);
    }
  };

  const renderItemIcon = (item: PaletteItem) => {
    if (item.kind === "view") {
      const Icon = TAB_ICONS[item.tabId as TabId] || Compass;
      return <Icon size={15} aria-hidden="true" className="cmd-palette-icon" />;
    }
    if (item.kind === "action") {
      if (item.actionId === "refresh-data") return <RefreshCw size={15} aria-hidden="true" className="cmd-palette-icon" />;
      if (item.actionId === "reset-filters") return <RotateCcw size={15} aria-hidden="true" className="cmd-palette-icon" />;
      if (item.actionId.startsWith("toggle-")) return <Shuffle size={15} aria-hidden="true" className="cmd-palette-icon" />;
      if (item.actionId.startsWith("dataset:")) return <Database size={15} aria-hidden="true" className="cmd-palette-icon" />;
      return <SlidersHorizontal size={15} aria-hidden="true" className="cmd-palette-icon" />;
    }
    const fallbackIcon =
      item.entity.type === "artist" ? (
        <User size={15} aria-hidden="true" className="cmd-palette-icon" />
      ) : item.entity.type === "album" ? (
        <Disc3 size={15} aria-hidden="true" className="cmd-palette-icon" />
      ) : item.entity.type === "genre" ? (
        <Tag size={15} aria-hidden="true" className="cmd-palette-icon" />
      ) : (
        <Music2 size={15} aria-hidden="true" className="cmd-palette-icon" />
      );
    if (item.entity.image_url) {
      return (
        <ArtworkImg
          src={item.entity.image_url}
          fallbackNode={fallbackIcon}
          className={`cmd-palette-thumb ${item.entity.type === "artist" ? "round" : ""}`}
          placeholderClassName={`cmd-palette-thumb ${item.entity.type === "artist" ? "round" : ""}`}
          placeholderStyle={{
            display: "grid",
            placeItems: "center",
            background: "var(--bg-elevated)",
          }}
        />
      );
    }
    return fallbackIcon;
  };

  let runningIndex = 0;

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className="cmd-palette-backdrop" />
        <Dialog.Popup className="cmd-palette-popup" aria-label="Command Palette">
          <Dialog.Title className="sr-only">Command Palette</Dialog.Title>
          <div className="cmd-palette-search-row">
            <Search size={16} aria-hidden="true" className="cmd-palette-search-icon" />
            <input
              ref={inputRef}
              type="text"
              className="cmd-palette-input"
              placeholder="Jump to a view, search artists, tracks, albums, genres, or run an action…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={handleKeyDown}
              aria-label="Command Palette search"
              aria-autocomplete="list"
              aria-controls="cmd-palette-results"
              autoComplete="off"
              spellCheck={false}
            />
            {searching && (
              <span className="cmd-palette-searching mono" aria-live="polite">
                Searching…
              </span>
            )}
            <kbd className="cmd-kbd mono">Esc</kbd>
          </div>

          <div className="cmd-palette-chips" role="group" aria-label="Filter results by category">
            {CATEGORY_CHIPS.map((chip) => {
              const isSelected = category === chip.id;
              return (
                <button
                  key={chip.id}
                  type="button"
                  className={`cmd-chip ${isSelected ? "active" : ""}`}
                  aria-pressed={isSelected}
                  onClick={() => {
                    setCategory(chip.id);
                    inputRef.current?.focus();
                  }}
                >
                  {chip.label}
                </button>
              );
            })}
            <span className="cmd-scope-hint">
              <Sparkles size={11} aria-hidden="true" />
              {isLiveScope
                ? hasDataset
                  ? "Live + Export"
                  : "Live Spotify"
                : hasDataset
                ? "All-Time Export"
                : "No Data"}
            </span>
          </div>

          <div id="cmd-palette-results" ref={listRef} className="cmd-palette-list" role="listbox">
            {sections.length === 0 ? (
              <div className="cmd-palette-empty">
                {query.trim()
                  ? searching
                    ? "Searching your listening history…"
                    : `No matches for "${query.trim()}".`
                  : "Type to search artists, tracks, albums, or genres."}
              </div>
            ) : (
              sections.map((section) => (
                <div key={section.id} className="cmd-palette-section">
                  <div className="cmd-palette-section-title">{section.title}</div>
                  {section.items.map((item) => {
                    const idx = runningIndex++;
                    const isActive = idx === activeIndex;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        role="option"
                        aria-selected={isActive}
                        data-palette-idx={idx}
                        className={`cmd-palette-row ${isActive ? "active" : ""}`}
                        onMouseMove={() => {
                          if (activeIndex !== idx) setActiveIndex(idx);
                        }}
                        onClick={() => executeItem(item)}
                      >
                        <span className="cmd-palette-row-left">
                          {renderItemIcon(item)}
                          <span className="cmd-palette-row-text">
                            <span className="cmd-palette-row-label clamp-1">{item.label}</span>
                            {item.subtitle && (
                              <span className="cmd-palette-row-sub clamp-1">{item.subtitle}</span>
                            )}
                          </span>
                        </span>
                        <span className="cmd-palette-row-right">
                          {item.kind === "view" && item.active && (
                            <span className="cmd-badge cmd-badge-emerald">Current</span>
                          )}
                          {item.kind === "action" && item.badge && (
                            <span className="cmd-badge">{item.badge}</span>
                          )}
                          {item.kind === "entity" && (
                            <>
                              {item.entity.liveOnly ? (
                                <span className="cmd-badge cmd-badge-emerald">Live only</span>
                              ) : item.entity.plays > 0 ? (
                                <span className="cmd-plays mono">
                                  {item.entity.plays.toLocaleString()} plays
                                </span>
                              ) : item.entity.fromLive ? (
                                <span className="cmd-badge">Live</span>
                              ) : null}
                            </>
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ))
            )}
          </div>

          <div className="cmd-palette-footer">
            <span>
              <kbd className="cmd-kbd mono">↑↓</kbd> Navigate
            </span>
            <span>
              <kbd className="cmd-kbd mono">↵</kbd> Open
            </span>
            <span>
              <kbd className="cmd-kbd mono">Esc</kbd> Close
            </span>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
};
