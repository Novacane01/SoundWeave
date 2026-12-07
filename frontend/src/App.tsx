import React, { useCallback, useEffect, useState } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { Menu, Search, X } from "lucide-react";
import { toast, Toaster } from "sonner";
import { api, clearClientAnalyticsCache, isDemoMode, subscribeDataVersionChange } from "./api";
import { CommandPalette } from "./components/CommandPalette";
import { DatasetsView } from "./components/DatasetsView";
import { EntityDrawer, type SelectedEntity } from "./components/EntityDrawer";
import { FilterBar } from "./components/FilterBar";
import { GenreTimelineView } from "./components/GenreTimelineView";
import { GraphLabView } from "./components/GraphLabView";
import { HabitsView } from "./components/HabitsView";
import { HelpView } from "./components/HelpView";
import { HomeView } from "./components/HomeView";
import { HostedLoginView } from "./components/HostedLoginView";
import { OverviewView } from "./components/OverviewView";
import { RecommendationsView } from "./components/RecommendationsView";
import { NAV_GROUPS, Sidebar, SidebarContent, type TabId } from "./components/Sidebar";
import { TimeMachineView } from "./components/TimeMachineView";
import { TooltipProvider } from "./components/Tooltip";
import type { SpotifyAuthNotice } from "./components/SpotifyConnectCard";
import type {
  AuthStatusResponse,
  Dataset,
  EnrichmentStatus,
  GlobalFilters,
  HostedUser,
  ListeningSourceMode,
  ScopeMode,
  SpotifyConnectionStatus,
  SpotifyTimeRange,
} from "./types";

const DEFAULT_MEDIA = ["music"];
const KEEP_ALIVE_TABS: TabId[] = [
  "home",
  "recommendations",
  "time_machine",
  "overview",
  "genres",
  "graph",
  "habits",
];
const ANALYTICS_FILTER_TABS: TabId[] = ["overview", "genres", "graph", "habits"];
const TOASTER_OPTIONS = {
  style: {
    background: "var(--bg-elevated)",
    color: "var(--ink-primary)",
    border: "1px solid var(--border-strong)",
    fontFamily: "var(--font-sans)",
    fontSize: "var(--text-sm)",
  },
} as const;

function labelForTab(tab: TabId): string {
  for (const g of NAV_GROUPS) {
    const found = g.items.find((i) => i.id === tab);
    if (found) return found.label;
  }
  return "SoundWeave";
}

export default function App() {
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [activeTab, setActiveTab] = useState<TabId>("home");
  const [mountedTabs, setMountedTabs] = useState<Set<TabId>>(() => new Set<TabId>(["home"]));
  const [mobileNavOpen, setMobileNavOpen] = useState<boolean>(false);
  const [filters, setFilters] = useState<GlobalFilters | null>(null);
  const [listeningSource, setListeningSource] = useState<ListeningSourceMode>("auto");
  const [scopeMode, setScopeMode] = useState<ScopeMode>("last12m");
  const [liveTimeRange, setLiveTimeRange] = useState<SpotifyTimeRange>("long_term");
  const [useDatasetLatest12m, setUseDatasetLatest12m] = useState<boolean>(false);
  const [cacheEpoch, setCacheEpoch] = useState<number>(0);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [enrichment, setEnrichment] = useState<EnrichmentStatus | null>(null);
  const [spotifyStatus, setSpotifyStatus] = useState<SpotifyConnectionStatus | null>(null);
  const [spotifyAuthNotice, setSpotifyAuthNotice] = useState<SpotifyAuthNotice | null>(null);
  const [broadGenres, setBroadGenres] = useState<string[]>([]);
  const [selectedEntity, setSelectedEntity] = useState<SelectedEntity | null>(null);
  const [paletteOpen, setPaletteOpen] = useState<boolean>(false);
  const [bootError, setBootError] = useState<string | null>(null);
  const [bootLoaded, setBootLoaded] = useState<boolean>(false);
  const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null);

  const handleSelectTab = useCallback((tab: TabId) => {
    setActiveTab(tab);
    setMobileNavOpen(false);
    if (KEEP_ALIVE_TABS.includes(tab)) {
      setMountedTabs((prev) => {
        if (prev.has(tab)) return prev;
        const next = new Set(prev);
        next.add(tab);
        return next;
      });
    }
  }, []);

  useEffect(() => {
    document.title = `${labelForTab(activeTab)} · SoundWeave`;
  }, [activeTab]);

  // Expose open modal state so global window Escape/shortcut handlers yield to dialogs
  useEffect(() => {
    if (selectedEntity || mobileNavOpen || paletteOpen) {
      document.body.dataset.modalOpen = "true";
    } else {
      delete document.body.dataset.modalOpen;
    }
    return () => {
      delete document.body.dataset.modalOpen;
    };
  }, [selectedEntity, mobileNavOpen, paletteOpen]);

  // Global Cmd/Ctrl+K trigger for zero-animation Command Palette
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "k") {
        // Yield if a destructive AlertDialog is active
        if (document.querySelector('[role="alertdialog"]')) return;
        e.preventDefault();
        setMobileNavOpen(false);
        setPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const initFiltersForDataset = useCallback((ds: Dataset): GlobalFilters => {
    return {
      datasetId: ds.id,
      startDate: ds.min_ts ? ds.min_ts.slice(0, 10) : "",
      endDate: ds.max_ts ? ds.max_ts.slice(0, 10) : "",
      minSeconds: 30,
      includeSkipped: false,
      shuffleMode: "all",
      mediaTypes: DEFAULT_MEDIA,
      broadGenre: "",
    };
  }, []);

  useEffect(() => {
    return subscribeDataVersionChange(() => {
      setCacheEpoch((e) => e + 1);
    });
  }, []);

  const loadDatasets = useCallback(
    async (preferId?: number, spotifyConnectedOverride?: boolean) => {
      try {
        const res = await api.getDatasets();
        setDatasets(res.datasets);
        setBootError(null);
        setBootLoaded(true);
        if (res.datasets.length > 0) {
          const chosen =
            (preferId ? res.datasets.find((d) => d.id === preferId) : undefined) ||
            (filters ? res.datasets.find((d) => d.id === filters.datasetId) : undefined) ||
            res.datasets[0];
          setFilters((prev) =>
            prev && prev.datasetId === chosen.id ? prev : initFiltersForDataset(chosen)
          );
        } else {
          setFilters(null);
          setSelectedEntity(null);
          setScopeMode("last12m");
          setListeningSource("auto");
          const isConnected =
            spotifyConnectedOverride !== undefined
              ? spotifyConnectedOverride
              : Boolean(spotifyStatus?.connected);
          if (!isConnected) {
            setActiveTab((prev) => (prev === "help" ? prev : "datasets"));
          }
        }
      } catch (err: unknown) {
        setBootError(err instanceof Error ? err.message : "Could not reach backend API.");
      }
    },
    [filters, initFiltersForDataset, spotifyStatus?.connected]
  );

  const refreshEnrichment = useCallback(() => {
    api.getEnrichmentStatus().then(setEnrichment).catch(() => {});
  }, []);

  const refreshSpotifyStatus = useCallback(() => {
    api.getSpotifyStatus(false).then(setSpotifyStatus).catch(() => {});
  }, []);

  const bootApp = useCallback(async () => {
    const auth = await api.getAuthStatus();
    setAuthStatus(auth);
    if (auth.hosted_mode && !auth.authenticated) {
      setBootLoaded(true);
      setBootError(null);
      return;
    }

    let connected = false;
    try {
      const sp = await api.getSpotifyStatus(false);
      setSpotifyStatus(sp);
      connected = Boolean(sp?.connected);
    } catch {
      // ignore; datasets boot still proceeds
    }
    await loadDatasets(undefined, connected);
    refreshEnrichment();
    api
      .getTaxonomy()
      .then((res) => setBroadGenres(res.broad_genres))
      .catch(() => {});
  }, [loadDatasets, refreshEnrichment]);

  const handleHostedSignIn = useCallback(
    (user: HostedUser) => {
      clearClientAnalyticsCache();
      setActiveTab("home");
      setMountedTabs(new Set<TabId>(["home"]));
      setAuthStatus({ hosted_mode: true, authenticated: true, user });
      setBootLoaded(false);
      void bootApp();
    },
    [bootApp]
  );

  const handleHostedSignOut = useCallback(async () => {
    try {
      await api.logoutHosted();
    } catch {
      // ignore
    }
    clearClientAnalyticsCache();
    setDatasets([]);
    setFilters(null);
    setSpotifyStatus(null);
    setEnrichment(null);
    setSelectedEntity(null);
    setActiveTab("home");
    setMountedTabs(new Set<TabId>(["home"]));
    setAuthStatus({ hosted_mode: true, authenticated: false, user: null });
  }, []);

  const handleFilterChange = useCallback((next: GlobalFilters) => {
    setFilters(next);
    if (isDemoMode) {
      toast.info("Demo Mode uses pre-computed snapshots", {
        id: "demo-filter-notice",
        description: "Run SoundWeave locally to apply custom cross-filter combinations across your full history.",
      });
    }
  }, []);

  useEffect(() => {
    void bootApp();

    const params = new URLSearchParams(window.location.search);
    const authResult = params.get("spotify_auth");
    if (authResult) {
      if (authResult === "success") {
        setSpotifyAuthNotice({
          kind: "success",
          message: "Spotify account connected. Your tokens are stored locally and ready to use.",
        });
      } else {
        setSpotifyAuthNotice({
          kind: "error",
          message: params.get("spotify_error") || "Spotify sign-in did not complete. Try connecting again.",
        });
      }
      handleSelectTab("datasets");
      params.delete("spotify_auth");
      params.delete("spotify_error");
      const cleanQuery = params.toString();
      const cleanUrl = `${window.location.pathname}${cleanQuery ? `?${cleanQuery}` : ""}${window.location.hash}`;
      window.history.replaceState({}, "", cleanUrl);
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!enrichment?.running) return;
    const t = setInterval(refreshEnrichment, 1500);
    return () => clearInterval(t);
  }, [enrichment?.running, refreshEnrichment]);

  useEffect(() => {
    if (!filters) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      const tasks: (() => Promise<unknown>)[] = [
        () =>
          api.getGenreTimeline(filters, {
            granularity: "quarter",
            level: "broad",
            topN: 10,
            valueMode: "hours",
            includeUnclassified: false,
          }),
        () => api.getHabits(filters),
        () =>
          api.getGraph(filters, {
            nodeType: "artist",
            edgeMode: "genre",
            topN: 75,
            minPlays: 5,
            minEdgeWeight: 0.14,
            sessionGapMinutes: 30,
          }),
      ];
      for (const run of tasks) {
        if (cancelled) return;
        try {
          await run();
        } catch {
          // Ignore prefetch errors; active view will surface errors if needed
        }
      }
    }, 650);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [filters, cacheEpoch]);

  const activeDataset = datasets.find((d) => d.id === filters?.datasetId) || datasets[0];

  useEffect(() => {
    setUseDatasetLatest12m(false);
  }, [activeDataset?.id, spotifyStatus?.connected]);

  const handleSelectDataset = useCallback(
    (id: number) => {
      const ds = datasets.find((d) => d.id === id);
      if (ds) {
        setFilters(initFiltersForDataset(ds));
      }
    },
    [datasets, initFiltersForDataset]
  );

  const handleResetFilters = useCallback(() => {
    if (activeDataset) {
      setFilters(initFiltersForDataset(activeDataset));
    }
  }, [activeDataset, initFiltersForDataset]);

  const handleRefreshData = useCallback(async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await api.refreshCache();
      refreshEnrichment();
      api
        .getTaxonomy()
        .then((res) => setBroadGenres(res.broad_genres))
        .catch(() => {});
    } catch {
      clearClientAnalyticsCache();
      setCacheEpoch((e) => e + 1);
    } finally {
      setRefreshing(false);
    }
  }, [refreshing, refreshEnrichment]);

  const handlePaletteSwitchScope = useCallback(
    (next: ScopeMode) => {
      setScopeMode(next);
      setListeningSource(next === "export" ? "export" : "auto");
      toast.success(
        next === "export" ? "Switched to All-Time Export" : "Switched to Last 12 Months"
      );
    },
    []
  );

  const handlePaletteResetFilters = useCallback(() => {
    handleResetFilters();
    toast.success("Global filters reset");
  }, [handleResetFilters]);

  const handlePaletteRefreshData = useCallback(() => {
    handleRefreshData();
    toast("Refreshing cached analytics…");
  }, [handleRefreshData]);

  const handlePaletteToggleShuffleMode = useCallback(
    (mode: "all" | "intentional_only" | "shuffle_only") => {
      setFilters((prev) => (prev ? { ...prev, shuffleMode: mode } : prev));
      const label =
        mode === "intentional_only"
          ? "Intentional Plays Only"
          : mode === "shuffle_only"
          ? "Shuffle Plays Only"
          : "All Plays";
      toast.success(`Playback filter: ${label}`);
    },
    []
  );

  const handlePaletteToggleIncludeSkipped = useCallback(() => {
    setFilters((prev) => {
      if (!prev) return prev;
      const nextVal = !prev.includeSkipped;
      toast.success(nextVal ? "Including skipped plays" : "Excluding skipped plays");
      return { ...prev, includeSkipped: nextVal };
    });
  }, []);

  const handlePaletteSelectDataset = useCallback(
    (id: number) => {
      const ds = datasets.find((d) => d.id === id);
      handleSelectDataset(id);
      if (ds) toast.success(`Active dataset: ${ds.name}`);
    },
    [datasets, handleSelectDataset]
  );

  if (bootError) {
    return (
      <div className="loading-state" style={{ height: "100dvh", flexDirection: "column", gap: 12 }}>
        <div style={{ fontSize: "1rem", fontWeight: 600 }}>Unable to reach the SoundWeave backend</div>
        <div style={{ color: "var(--ink-muted)", fontSize: "var(--text-sm)" }}>{bootError}</div>
        <button type="button" className="btn btn-primary" onClick={() => void bootApp()}>
          Retry Connection
        </button>
      </div>
    );
  }

  if (!bootLoaded) {
    return (
      <div className="loading-state" style={{ height: "100dvh" }}>
        Initializing SoundWeave…
      </div>
    );
  }

  if (authStatus?.hosted_mode && !authStatus.authenticated) {
    return (
      <>
        <HostedLoginView onSignedIn={handleHostedSignIn} />
        <Toaster position="bottom-right" theme="dark" closeButton toastOptions={TOASTER_OPTIONS} />
      </>
    );
  }

  const hostedMode = Boolean(authStatus?.hosted_mode);
  const hostedUser = authStatus?.user ?? null;
  const isHostedAdmin = hostedMode ? Boolean(hostedUser?.is_admin) : true;

  const hasDataset = Boolean(filters && activeDataset);
  const isSpotifyConnected = Boolean(spotifyStatus?.connected);
  const canUseAnalyticsTabs = hasDataset || isSpotifyConnected;

  return (
    <TooltipProvider>
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>

      <div className="app-shell">
        <Sidebar
          activeTab={activeTab}
          onSelectTab={handleSelectTab}
          onOpenCommandPalette={() => setPaletteOpen(true)}
          datasets={datasets}
          activeDatasetId={filters?.datasetId ?? null}
          onSelectDataset={handleSelectDataset}
          enrichment={enrichment}
          spotifyStatus={spotifyStatus}
          hostedUser={hostedUser}
          onSignOut={hostedMode ? handleHostedSignOut : undefined}
        />

        {/* Narrow-viewport / tablet top bar (< 1040px) */}
        <div className="mobile-nav-bar">
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <button
              type="button"
              className="btn btn-icon"
              aria-label="Open navigation menu"
              onClick={() => setMobileNavOpen(true)}
            >
              <Menu size={17} aria-hidden="true" />
            </button>
            <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
              <button
                type="button"
                className="mobile-brand-btn"
                aria-label="SoundWeave — go to Home / Recent"
                onClick={() => handleSelectTab("home")}
              >
                <img
                  src="/logo-mark.png"
                  alt="SoundWeave"
                  className="mobile-brand-mark"
                  width={256}
                  height={134}
                  decoding="async"
                />
              </button>
              <span className="mobile-nav-sep" aria-hidden="true">/</span>
              <span className="mobile-nav-title clamp-1">{labelForTab(activeTab)}</span>
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <button
              type="button"
              className="btn btn-icon"
              aria-label="Open Command Palette"
              onClick={() => setPaletteOpen(true)}
            >
              <Search size={16} aria-hidden="true" />
            </button>
            {spotifyStatus?.connected && (
              <span className="pill pill-emerald" style={{ fontSize: "0.7rem" }}>
                <span className="live-dot" aria-hidden="true" /> Live
              </span>
            )}
          </div>
        </div>

        {/* Slide-over Navigation Drawer for narrow viewports (< 1040px) */}
        <Dialog.Root open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
          <Dialog.Portal>
            <Dialog.Backdrop className="drawer-backdrop" />
            <Dialog.Popup className="nav-drawer-panel" aria-label="Navigation menu">
              <Dialog.Close className="btn btn-icon nav-drawer-close" aria-label="Close navigation menu">
                <X size={16} aria-hidden="true" />
              </Dialog.Close>
              <SidebarContent
                activeTab={activeTab}
                onSelectTab={handleSelectTab}
                onOpenCommandPalette={() => {
                  setMobileNavOpen(false);
                  setPaletteOpen(true);
                }}
                datasets={datasets}
                activeDatasetId={filters?.datasetId ?? null}
                onSelectDataset={handleSelectDataset}
                enrichment={enrichment}
                spotifyStatus={spotifyStatus}
                hostedUser={hostedUser}
                onSignOut={hostedMode ? handleHostedSignOut : undefined}
                idPrefix="mobile-nav"
              />
            </Dialog.Popup>
          </Dialog.Portal>
        </Dialog.Root>

        <div className="main-column">
          {isDemoMode && (
            <div className="demo-mode-banner" role="region" aria-label="Demo Mode notice">
              <div className="demo-mode-banner-left">
                <span className="pill pill-emerald">Demo Mode</span>
                <span className="clamp-1">
                  Exploring a curated synthetic listening history (2020–2026). Saved Crate changes persist in your browser.
                </span>
              </div>
              <a
                href={
                  (import.meta as unknown as { env?: Record<string, string | undefined> }).env
                    ?.VITE_GITHUB_REPO_URL || "https://github.com/Novacane01/SoundWeave"
                }
                target="_blank"
                rel="noreferrer"
                className="demo-mode-link"
              >
                Run locally with your Spotify history →
              </a>
            </div>
          )}

          {hasDataset && filters && activeDataset && ANALYTICS_FILTER_TABS.includes(activeTab) && (
            <FilterBar
              filters={filters}
              minDateBound={activeDataset.min_ts?.slice(0, 10) || ""}
              maxDateBound={activeDataset.max_ts?.slice(0, 10) || ""}
              availableBroadGenres={broadGenres}
              isLiveSpotifyScope={scopeMode === "last12m" && Boolean(spotifyStatus?.connected)}
              isDateLockedToLast12m={scopeMode === "last12m"}
              onChange={handleFilterChange}
              onReset={handleResetFilters}
              onRefresh={handleRefreshData}
              refreshing={refreshing}
            />
          )}

          <main
            id="main-content"
            className={`main-scroll${
              canUseAnalyticsTabs && (activeTab === "time_machine" || activeTab === "graph")
                ? " main-scroll-fit"
                : ""
            }`}
          >
            {!canUseAnalyticsTabs && activeTab !== "datasets" && activeTab !== "help" && (
              <div className="page-container">
                <div className="card" style={{ padding: 28, textAlign: "center", maxWidth: 520, margin: "48px auto" }}>
                  <h2 className="card-title" style={{ justifyContent: "center", marginBottom: 8 }}>
                    No Dataset or Spotify Account Connected
                  </h2>
                  <p style={{ fontSize: "var(--text-sm)", color: "var(--ink-secondary)", marginBottom: 18 }}>
                    Connect your Spotify account for live listening analytics, or import a Spotify Extended Streaming History export in Datasets &amp; Spotify for all-time history and Time Machine eras.
                  </p>
                  <button type="button" className="btn btn-primary" onClick={() => handleSelectTab("datasets")}>
                    Open Datasets &amp; Spotify
                  </button>
                </div>
              </div>
            )}

            {canUseAnalyticsTabs && mountedTabs.has("home") && (
              <div className="page-container" style={{ display: activeTab === "home" ? "block" : "none" }}>
                <HomeView
                  activeDataset={activeDataset}
                  spotifyStatus={spotifyStatus}
                  listeningSource={listeningSource}
                  onChangeListeningSource={setListeningSource}
                  isActive={activeTab === "home"}
                  cacheEpoch={cacheEpoch}
                  onInspect={setSelectedEntity}
                  onGoToRecommendations={() => handleSelectTab("recommendations")}
                  onGoToConnect={() => handleSelectTab("datasets")}
                />
              </div>
            )}

            {canUseAnalyticsTabs && mountedTabs.has("recommendations") && (
              <div className="page-container" style={{ display: activeTab === "recommendations" ? "block" : "none" }}>
                <RecommendationsView
                  activeDataset={activeDataset}
                  spotifyStatus={spotifyStatus}
                  listeningSource={listeningSource}
                  onChangeListeningSource={setListeningSource}
                  isActive={activeTab === "recommendations"}
                  cacheEpoch={cacheEpoch}
                  onInspect={setSelectedEntity}
                  onGoToConnect={() => handleSelectTab("datasets")}
                />
              </div>
            )}

            {canUseAnalyticsTabs && mountedTabs.has("time_machine") && (
              <div
                style={{
                  display: activeTab === "time_machine" ? "flex" : "none",
                  flex: 1,
                  minHeight: 0,
                  flexDirection: "column",
                }}
              >
                <TimeMachineView
                  activeDataset={activeDataset}
                  isActive={activeTab === "time_machine"}
                  cacheEpoch={cacheEpoch}
                  onInspect={setSelectedEntity}
                  onGoToDatasets={() => handleSelectTab("datasets")}
                />
              </div>
            )}

            {canUseAnalyticsTabs && mountedTabs.has("overview") && (
              <div className="page-container" style={{ display: activeTab === "overview" ? "block" : "none" }}>
                <OverviewView
                  filters={filters}
                  activeDataset={activeDataset}
                  spotifyStatus={spotifyStatus}
                  scopeMode={scopeMode}
                  onChangeScopeMode={setScopeMode}
                  liveTimeRange={liveTimeRange}
                  onChangeLiveTimeRange={setLiveTimeRange}
                  useDatasetLatest12m={useDatasetLatest12m}
                  onChangeUseDatasetLatest12m={setUseDatasetLatest12m}
                  isActive={activeTab === "overview"}
                  cacheEpoch={cacheEpoch}
                  onInspect={setSelectedEntity}
                  onGoToEnrichment={() => handleSelectTab("datasets")}
                  onQuickFilterGenre={(g) =>
                    setFilters((prev) => (prev ? { ...prev, broadGenre: g } : prev))
                  }
                />
              </div>
            )}

            {canUseAnalyticsTabs && mountedTabs.has("genres") && (
              <div className="page-container" style={{ display: activeTab === "genres" ? "block" : "none" }}>
                <GenreTimelineView
                  filters={filters}
                  activeDataset={activeDataset}
                  spotifyStatus={spotifyStatus}
                  scopeMode={scopeMode}
                  onChangeScopeMode={setScopeMode}
                  useDatasetLatest12m={useDatasetLatest12m}
                  onChangeUseDatasetLatest12m={setUseDatasetLatest12m}
                  isActive={activeTab === "genres"}
                  cacheEpoch={cacheEpoch}
                  onInspect={setSelectedEntity}
                  onGoToEnrichment={() => handleSelectTab("datasets")}
                />
              </div>
            )}

            {canUseAnalyticsTabs && mountedTabs.has("graph") && (
              <div
                style={{
                  display: activeTab === "graph" ? "flex" : "none",
                  flex: 1,
                  minHeight: 0,
                  flexDirection: "column",
                }}
              >
                <GraphLabView
                  filters={filters}
                  activeDataset={activeDataset}
                  spotifyStatus={spotifyStatus}
                  scopeMode={scopeMode}
                  onChangeScopeMode={setScopeMode}
                  useDatasetLatest12m={useDatasetLatest12m}
                  onChangeUseDatasetLatest12m={setUseDatasetLatest12m}
                  isActive={activeTab === "graph"}
                  cacheEpoch={cacheEpoch}
                  onInspect={setSelectedEntity}
                  onGoToEnrichment={() => handleSelectTab("datasets")}
                />
              </div>
            )}

            {canUseAnalyticsTabs && mountedTabs.has("habits") && (
              <div className="page-container" style={{ display: activeTab === "habits" ? "block" : "none" }}>
                <HabitsView
                  filters={filters}
                  activeDataset={activeDataset}
                  spotifyStatus={spotifyStatus}
                  scopeMode={scopeMode}
                  onChangeScopeMode={setScopeMode}
                  useDatasetLatest12m={useDatasetLatest12m}
                  onChangeUseDatasetLatest12m={setUseDatasetLatest12m}
                  isActive={activeTab === "habits"}
                  cacheEpoch={cacheEpoch}
                  onInspect={setSelectedEntity}
                  onGoToEnrichment={() => handleSelectTab("datasets")}
                />
              </div>
            )}

            {activeTab === "datasets" && (
              <div className="page-container">
                <DatasetsView
                  datasets={datasets}
                  activeDatasetId={filters?.datasetId ?? null}
                  enrichment={enrichment}
                  spotifyStatus={spotifyStatus}
                  spotifyAuthNotice={spotifyAuthNotice}
                  onDismissSpotifyNotice={() => setSpotifyAuthNotice(null)}
                  onSpotifyStatusChanged={setSpotifyStatus}
                  onRefreshSpotifyStatus={refreshSpotifyStatus}
                  onSelectDataset={handleSelectDataset}
                  onDatasetsChanged={loadDatasets}
                  onRefreshEnrichment={refreshEnrichment}
                  hostedMode={hostedMode}
                  isHostedAdmin={isHostedAdmin}
                />
              </div>
            )}

            {activeTab === "help" && (
              <div className="page-container">
                <HelpView onNavigateTab={handleSelectTab} />
              </div>
            )}
          </main>
        </div>

        {(filters || selectedEntity) && (
          <EntityDrawer
            entity={selectedEntity}
            filters={filters}
            cacheEpoch={cacheEpoch}
            onClose={() => setSelectedEntity(null)}
            onInspect={setSelectedEntity}
          />
        )}

        <CommandPalette
          open={paletteOpen}
          onOpenChange={setPaletteOpen}
          activeTab={activeTab}
          onSelectTab={handleSelectTab}
          onInspectEntity={setSelectedEntity}
          datasets={datasets}
          activeDatasetId={filters?.datasetId ?? null}
          onSelectDataset={handlePaletteSelectDataset}
          filters={filters}
          scopeMode={scopeMode}
          spotifyStatus={spotifyStatus}
          onSwitchScope={handlePaletteSwitchScope}
          onResetFilters={handlePaletteResetFilters}
          onRefreshData={handlePaletteRefreshData}
          onToggleShuffleMode={handlePaletteToggleShuffleMode}
          onToggleIncludeSkipped={handlePaletteToggleIncludeSkipped}
        />
      </div>

      <Toaster
        theme="dark"
        position="bottom-right"
        closeButton
        toastOptions={{
          style: {
            background: "#1c1a17",
            border: "1px solid rgba(245, 241, 234, 0.16)",
            color: "#f5f1ea",
            fontFamily: "var(--font-sans)",
            fontSize: "0.82rem",
          },
        }}
      />
    </TooltipProvider>
  );
}
