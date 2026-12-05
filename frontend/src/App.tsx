import React, { useCallback, useEffect, useState } from "react";
import { api, clearClientAnalyticsCache, subscribeDataVersionChange } from "./api";
import { DatasetsView } from "./components/DatasetsView";
import { EntityDrawer, type SelectedEntity } from "./components/EntityDrawer";
import { FilterBar } from "./components/FilterBar";
import { GenreTimelineView } from "./components/GenreTimelineView";
import { GraphLabView } from "./components/GraphLabView";
import { HabitsView } from "./components/HabitsView";
import { HelpView } from "./components/HelpView";
import { HomeView } from "./components/HomeView";
import { OverviewView } from "./components/OverviewView";
import { RecommendationsView } from "./components/RecommendationsView";
import { Sidebar, type TabId } from "./components/Sidebar";
import { TimeMachineView } from "./components/TimeMachineView";
import type { SpotifyAuthNotice } from "./components/SpotifyConnectCard";
import type {
  Dataset,
  EnrichmentStatus,
  GlobalFilters,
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

export default function App() {
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [activeTab, setActiveTab] = useState<TabId>("home");
  const [mountedTabs, setMountedTabs] = useState<Set<TabId>>(() => new Set<TabId>(["home"]));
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
  const [bootError, setBootError] = useState<string | null>(null);
  const [bootLoaded, setBootLoaded] = useState<boolean>(false);

  const handleSelectTab = useCallback((tab: TabId) => {
    setActiveTab(tab);
    if (KEEP_ALIVE_TABS.includes(tab)) {
      setMountedTabs((prev) => {
        if (prev.has(tab)) return prev;
        const next = new Set(prev);
        next.add(tab);
        return next;
      });
    }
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

  // Automatically bump cacheEpoch whenever backend data_version advances (enrichment, taxonomy, uploads, refresh)
  useEffect(() => {
    return subscribeDataVersionChange(() => {
      setCacheEpoch((e) => e + 1);
    });
  }, []);

  const loadDatasets = useCallback(
    async (preferId?: number) => {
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
          setActiveTab((prev) => (prev === "help" ? prev : "datasets"));
        }
      } catch (err: unknown) {
        setBootError(err instanceof Error ? err.message : "Could not reach backend API.");
      }
    },
    [filters, initFiltersForDataset]
  );

  const refreshEnrichment = useCallback(() => {
    api.getEnrichmentStatus().then(setEnrichment).catch(() => {});
  }, []);

  const refreshSpotifyStatus = useCallback(() => {
    api.getSpotifyStatus(false).then(setSpotifyStatus).catch(() => {});
  }, []);

  useEffect(() => {
    loadDatasets();
    refreshEnrichment();
    refreshSpotifyStatus();
    api
      .getTaxonomy()
      .then((res) => setBroadGenres(res.broad_genres))
      .catch(() => {});

    // Handle redirect back from /api/spotify/callback
    const params = new URLSearchParams(window.location.search);
    const authResult = params.get("spotify_auth");
    if (authResult) {
      if (authResult === "success") {
        setSpotifyAuthNotice({
          kind: "success",
          message: "Spotify account connected! Your OAuth tokens are stored locally and ready to use.",
        });
      } else {
        setSpotifyAuthNotice({
          kind: "error",
          message: params.get("spotify_error") || "Spotify sign-in did not complete.",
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

  // Poll enrichment status while a job is running
  useEffect(() => {
    if (!enrichment?.running) return;
    const t = setInterval(refreshEnrichment, 1500);
    return () => clearInterval(t);
  }, [enrichment?.running, refreshEnrichment]);

  // Gently prefetch default views in the background so first tab switches are already warm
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
            edgeMode: "session",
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
          // Ignore prefetch errors; active view will retry if needed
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

  const handleSelectDataset = (id: number) => {
    const ds = datasets.find((d) => d.id === id);
    if (ds) {
      setFilters(initFiltersForDataset(ds));
    }
  };

  const handleResetFilters = () => {
    if (activeDataset) {
      setFilters(initFiltersForDataset(activeDataset));
    }
  };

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

  if (bootError) {
    return (
      <div className="loading-state" style={{ height: "100vh", flexDirection: "column", gap: 12 }}>
        <div style={{ fontSize: 16, fontWeight: 600 }}>Backend API unreachable</div>
        <div style={{ color: "var(--text-muted)", fontSize: 13 }}>{bootError}</div>
        <button className="btn btn-primary" onClick={() => loadDatasets()}>
          Retry Connection
        </button>
      </div>
    );
  }

  if (!bootLoaded) {
    return <div className="loading-state" style={{ height: "100vh" }}>Initializing SoundWeave...</div>;
  }

  const hasDataset = Boolean(filters && activeDataset);

  return (
    <div className="app-shell">
      <Sidebar
        activeTab={activeTab}
        onSelectTab={handleSelectTab}
        datasets={datasets}
        activeDatasetId={filters?.datasetId ?? null}
        onSelectDataset={handleSelectDataset}
        enrichment={enrichment}
        spotifyStatus={spotifyStatus}
      />

      <div className="main-column">
        {hasDataset && filters && activeDataset && ANALYTICS_FILTER_TABS.includes(activeTab) && (
          <FilterBar
            filters={filters}
            minDateBound={activeDataset.min_ts?.slice(0, 10) || ""}
            maxDateBound={activeDataset.max_ts?.slice(0, 10) || ""}
            availableBroadGenres={broadGenres}
            onChange={setFilters}
            onReset={handleResetFilters}
            onRefresh={handleRefreshData}
            refreshing={refreshing}
          />
        )}

        <main
          className={`main-scroll${
            hasDataset && (activeTab === "time_machine" || activeTab === "graph") ? " main-scroll-fit" : ""
          }`}
        >
          {!hasDataset && activeTab !== "datasets" && activeTab !== "help" && (
            <div className="page-container">
              <div className="card" style={{ padding: 28, textAlign: "center", maxWidth: 520, margin: "48px auto" }}>
                <h3 className="card-title" style={{ justifyContent: "center", marginBottom: 8 }}>
                  No Dataset Loaded
                </h3>
                <p style={{ fontSize: 13, color: "var(--text-secondary)", marginBottom: 18 }}>
                  Your streaming export has been ejected. Import a Spotify Extended Streaming History export to explore your analytics and graphs.
                </p>
                <button className="btn btn-primary" onClick={() => handleSelectTab("datasets")}>
                  Go to Datasets &amp; Spotify
                </button>
              </div>
            </div>
          )}

          {hasDataset && activeDataset && mountedTabs.has("home") && (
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

          {hasDataset && activeDataset && mountedTabs.has("recommendations") && (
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

          {hasDataset && activeDataset && mountedTabs.has("time_machine") && (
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

          {hasDataset && filters && activeDataset && mountedTabs.has("overview") && (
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
                onQuickFilterGenre={(g) => setFilters({ ...filters, broadGenre: g })}
              />
            </div>
          )}

          {hasDataset && filters && activeDataset && mountedTabs.has("genres") && (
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

          {hasDataset && filters && activeDataset && mountedTabs.has("graph") && (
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

          {hasDataset && filters && activeDataset && mountedTabs.has("habits") && (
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

      {filters && (
        <EntityDrawer
          entity={selectedEntity}
          filters={filters}
          cacheEpoch={cacheEpoch}
          onClose={() => setSelectedEntity(null)}
          onInspect={setSelectedEntity}
        />
      )}
    </div>
  );
}
