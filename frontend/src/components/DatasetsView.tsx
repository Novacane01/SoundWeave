import React, { useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  Database,
  KeyRound,
  Play,
  Plus,
  Sparkles,
  Square,
  Tags,
  Trash2,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import { api } from "../api";
import { colorForGenre } from "../colors";
import type {
  Dataset,
  EnrichmentStatus,
  PublicSettings,
  SpotifyConnectionStatus,
  TaxonomyResponse,
} from "../types";
import { SpotifyConnectCard, type SpotifyAuthNotice } from "./SpotifyConnectCard";
import { InfoTip, Tooltip } from "./Tooltip";

interface DatasetsViewProps {
  datasets: Dataset[];
  activeDatasetId: number | null;
  enrichment: EnrichmentStatus | null;
  spotifyStatus: SpotifyConnectionStatus | null;
  spotifyAuthNotice: SpotifyAuthNotice | null;
  onDismissSpotifyNotice: () => void;
  onSpotifyStatusChanged: (next: SpotifyConnectionStatus) => void;
  onRefreshSpotifyStatus: () => void;
  onSelectDataset: (id: number) => void;
  onDatasetsChanged: (selectId?: number) => void;
  onRefreshEnrichment: () => void;
  hostedMode?: boolean;
  isHostedAdmin?: boolean;
}

export const DatasetsView: React.FC<DatasetsViewProps> = ({
  datasets,
  activeDatasetId,
  enrichment,
  spotifyStatus,
  spotifyAuthNotice,
  onDismissSpotifyNotice,
  onSpotifyStatusChanged,
  onRefreshSpotifyStatus,
  onSelectDataset,
  onDatasetsChanged,
  onRefreshEnrichment,
  hostedMode = false,
  isHostedAdmin = true,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const ejectBtnRefs = useRef<Map<number, HTMLButtonElement | null>>(new Map());
  const [dragging, setDragging] = useState(false);
  const [uploadName, setUploadName] = useState("");
  const [uploading, setUploading] = useState(false);
  const [uploadMsg, setUploadMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  // API Settings
  const [settings, setSettings] = useState<PublicSettings | null>(null);
  const [spId, setSpId] = useState("");
  const [spSecret, setSpSecret] = useState("");
  const [lfmKey, setLfmKey] = useState("");
  const [settingsSavedMsg, setSettingsSavedMsg] = useState<string | null>(null);

  // Open Enrichment controls (MusicBrainz + ListenBrainz CC0, plus automatic Last.fm fallback when configured)
  const [useMusicBrainz, setUseMusicBrainz] = useState(true);
  const [useListenBrainz, setUseListenBrainz] = useState(true);
  const [retryUntagged, setRetryUntagged] = useState(false);
  const [maxArtists, setMaxArtists] = useState(100);
  const [maxTracks, setMaxTracks] = useState(100);

  // Genre taxonomy & overrides
  const [taxonomy, setTaxonomy] = useState<TaxonomyResponse | null>(null);
  const [newTagRaw, setNewTagRaw] = useState("");
  const [newTagBroad, setNewTagBroad] = useState("Indie & Alternative");
  const [taxonomyMsg, setTaxonomyMsg] = useState<string | null>(null);

  useEffect(() => {
    api.getSettings().then((r) => setSettings(r.settings));
  }, []);

  useEffect(() => {
    api.getTaxonomy(activeDatasetId ?? undefined).then(setTaxonomy);
  }, [activeDatasetId, enrichment?.cache.tagged_artists]);

  const handleFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    const defaultName =
      uploadName.trim() ||
      (files.length === 1 ? files[0].name.replace(/\.(zip|json)$/i, "") : "Imported Spotify History");
    setUploading(true);
    setUploadMsg(null);
    try {
      const res = await api.uploadDataset(defaultName, files);
      setUploadName("");
      setUploadMsg({
        kind: "success",
        text: `Imported “${res.dataset.name}” — ${res.dataset.total_rows.toLocaleString()} streams ready.`,
      });
      toast.success(`Imported “${res.dataset.name}”`);
      onDatasetsChanged(res.dataset.id);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setUploadMsg({
        kind: "error",
        text: `Import failed: ${msg}. Check that the archive contains Spotify Extended Streaming History JSON files and try again.`,
      });
      toast.error("Dataset import failed", { description: msg, duration: Infinity });
    } finally {
      setUploading(false);
    }
  };

  const handleDeleteDataset = async (id: number) => {
    setDeletingId(id);
    try {
      await api.deleteDataset(id);
      setConfirmDeleteId(null);
      toast.success("Dataset ejected from Personal Store");
      onDatasetsChanged();
      onRefreshEnrichment();
    } catch (err: unknown) {
      toast.error("Unable to eject dataset", {
        description: err instanceof Error ? err.message : "Try again.",
        duration: Infinity,
      });
    } finally {
      setDeletingId(null);
    }
  };

  const handleSaveKeys = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload: Record<string, string> = {};
    if (spId.trim()) payload.spotify_client_id = spId.trim();
    if (spSecret.trim()) payload.spotify_client_secret = spSecret.trim();
    if (lfmKey.trim()) payload.lastfm_api_key = lfmKey.trim();
    if (Object.keys(payload).length === 0) {
      toast("Enter at least one credential before saving.");
      return;
    }
    try {
      const res = await api.saveSettings(payload);
      setSettings(res.settings);
      onRefreshSpotifyStatus();
      setSpId("");
      setSpSecret("");
      setLfmKey("");
      setSettingsSavedMsg("Credentials saved in Personal Store.");
      toast.success("Credentials saved in Personal Store");
      setTimeout(() => setSettingsSavedMsg(null), 3500);
    } catch (err: unknown) {
      toast.error("Unable to save credentials", {
        description: err instanceof Error ? err.message : "Try again.",
        duration: Infinity,
      });
    }
  };

  const handleStartEnrichment = async () => {
    if (activeDatasetId === null && !spotifyStatus?.connected) return;
    const providers: string[] = [];
    if (useMusicBrainz) providers.push("musicbrainz");
    if (useListenBrainz) providers.push("listenbrainz");
    if (providers.length === 0) return;
    try {
      await api.startEnrichment({
        dataset_id: activeDatasetId,
        providers,
        max_artists: maxArtists,
        max_tracks: maxTracks,
        retry_untagged: retryUntagged,
      });
      onRefreshEnrichment();
    } catch (err: unknown) {
      toast.error("Unable to start enrichment", {
        description: err instanceof Error ? err.message : "Try again.",
        duration: Infinity,
      });
    }
  };

  const handleStopEnrichment = async () => {
    try {
      await api.stopEnrichment();
      onRefreshEnrichment();
    } catch (err: unknown) {
      toast.error("Unable to stop enrichment", {
        description: err instanceof Error ? err.message : "Try again.",
        duration: Infinity,
      });
    }
  };

  const handleArtistOverride = async (artistKey: string, broadGenre: string) => {
    if (!taxonomy) return;
    const nextOverrides = {
      ...taxonomy.overrides,
      artist_overrides: { ...taxonomy.overrides.artist_overrides },
    };
    if (broadGenre === "") {
      delete nextOverrides.artist_overrides[artistKey];
    } else {
      nextOverrides.artist_overrides[artistKey] = [broadGenre];
    }
    try {
      await api.saveTaxonomy(nextOverrides);
      const refreshed = await api.getTaxonomy(activeDatasetId ?? undefined);
      setTaxonomy(refreshed);
      onRefreshEnrichment();
      setTaxonomyMsg(`Updated genre mapping for “${artistKey}”.`);
      setTimeout(() => setTaxonomyMsg(null), 3000);
    } catch (err: unknown) {
      toast.error("Unable to save genre override", {
        description: err instanceof Error ? err.message : "Try again.",
        duration: Infinity,
      });
    }
  };

  const handleAddTagRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!taxonomy || !newTagRaw.trim()) return;
    const nextOverrides = {
      ...taxonomy.overrides,
      tag_to_broad: {
        ...taxonomy.overrides.tag_to_broad,
        [newTagRaw.trim().toLowerCase()]: newTagBroad,
      },
    };
    try {
      await api.saveTaxonomy(nextOverrides);
      const refreshed = await api.getTaxonomy(activeDatasetId ?? undefined);
      setTaxonomy(refreshed);
      setNewTagRaw("");
      onRefreshEnrichment();
      setTaxonomyMsg(`Mapped tag “${newTagRaw.trim()}” → ${newTagBroad}.`);
      setTimeout(() => setTaxonomyMsg(null), 3000);
    } catch (err: unknown) {
      toast.error("Unable to add tag rule", {
        description: err instanceof Error ? err.message : "Try again.",
        duration: Infinity,
      });
    }
  };

  const pct =
    enrichment && enrichment.total > 0
      ? Math.min(100, Math.round((enrichment.processed / enrichment.total) * 100))
      : 0;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      {/* Row 0: Spotify Account OAuth Connection */}
      <SpotifyConnectCard
        status={spotifyStatus}
        authNotice={spotifyAuthNotice}
        onDismissNotice={onDismissSpotifyNotice}
        onStatusChanged={onSpotifyStatusChanged}
        onClientIdSaved={() => {
          api.getSettings().then((r) => setSettings(r.settings)).catch(() => {});
        }}
        hostedMode={hostedMode}
        isHostedAdmin={isHostedAdmin}
      />

      {/* Row 1: Drag-and-Drop Importer + Loaded Datasets */}
      <div className="grid-2">
        <div className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">
                <Upload size={15} color="var(--accent)" /> Drag & Drop Spotify Export
              </h3>
              <p className="card-sub">
                Drop a Spotify Extended Streaming History .zip or JSON files to add a new profile
              </p>
            </div>
          </div>

          <div style={{ marginBottom: 10 }}>
            <input
              className="input"
              style={{ width: "100%" }}
              placeholder="Profile name (e.g., Alex's Spotify History)"
              value={uploadName}
              onChange={(e) => setUploadName(e.target.value)}
            />
          </div>

          <div
            className={`dropzone ${dragging ? "dragging" : ""}`}
            role="button"
            tabIndex={0}
            aria-label="Import Spotify Extended Streaming History zip or JSON files"
            onClick={() => fileInputRef.current?.click()}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              handleFiles(e.dataTransfer.files);
            }}
          >
            <Upload size={26} color="var(--accent)" style={{ marginBottom: 8 }} />
            <div style={{ fontWeight: 600, fontSize: 13.5 }}>
              {uploading ? "Importing streaming history into Personal Store…" : "Drop .zip or Streaming_History_*.json files here"}
            </div>
            <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 4 }}>
              or click to browse · shared genre cache automatically applies to new datasets
            </div>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".zip,.json"
              style={{ display: "none" }}
              onChange={(e) => handleFiles(e.target.files)}
            />
          </div>

          {uploadMsg &&
            (uploadMsg.kind === "error" ? (
              <div className="error-banner" role="alert" style={{ marginTop: 10 }}>
                <span>{uploadMsg.text}</span>
              </div>
            ) : (
              <div role="status" style={{ marginTop: 10, fontSize: "var(--text-xs)", color: "var(--accent)" }}>
                {uploadMsg.text}
              </div>
            ))}
        </div>

        <div className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">
                <Database size={15} color="var(--accent-cyan)" /> Loaded Datasets
              </h3>
              <p className="card-sub">Switch active dataset or remove imported profiles</p>
            </div>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {datasets.length === 0 && (
              <div
                style={{
                  padding: "18px 14px",
                  borderRadius: 10,
                  background: "rgba(255,255,255,0.025)",
                  border: "1px dashed var(--border-subtle)",
                  fontSize: 12.5,
                  color: "var(--text-muted)",
                  textAlign: "center",
                }}
              >
                No datasets loaded. Drop a Spotify Extended Streaming History <code className="mono">.zip</code> or JSON export on the left to load one.
              </div>
            )}
            {datasets.map((ds) => {
              const active = ds.id === activeDatasetId;
              const isConfirming = confirmDeleteId === ds.id;
              const isDeleting = deletingId === ds.id;
              return (
                <div
                  key={ds.id}
                  style={{
                    padding: "11px 13px",
                    borderRadius: 10,
                    background: active ? "var(--accent-soft)" : "rgba(245, 241, 234, 0.028)",
                    border: active ? "1px solid var(--accent-border)" : "1px solid var(--border-subtle)",
                    display: "flex",
                    flexWrap: "wrap",
                    alignItems: "center",
                    justifyContent: "space-between",
                    columnGap: 10,
                    rowGap: 8,
                  }}
                >
                  <button
                    type="button"
                    onClick={() => onSelectDataset(ds.id)}
                    aria-pressed={active}
                    style={{
                      flex: "1 1 200px",
                      minWidth: 0,
                      overflow: "hidden",
                      border: "none",
                      background: "transparent",
                      padding: 0,
                      color: "inherit",
                      font: "inherit",
                      textAlign: "start",
                      cursor: "pointer",
                    }}
                  >
                    <div
                      style={{
                        fontWeight: 600,
                        fontSize: 13.5,
                        display: "flex",
                        flexWrap: "wrap",
                        alignItems: "center",
                        gap: 8,
                        minWidth: 0,
                      }}
                    >
                      <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>
                        {ds.name}
                      </span>
                      {active && (
                        <span className="pill pill-emerald" style={{ flexShrink: 0 }}>
                          Active
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: 11.5, color: "var(--ink-muted)", marginTop: 3 }}>
                      <span className="mono">{ds.total_rows.toLocaleString()}</span> total rows ·{" "}
                      <span className="mono">{ds.music_rows.toLocaleString()}</span> music ·{" "}
                      <span className="mono">
                        {ds.min_ts?.slice(0, 10)} → {ds.max_ts?.slice(0, 10)}
                      </span>
                    </div>
                  </button>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                      flexShrink: 0,
                      marginInlineStart: "auto",
                    }}
                  >
                    {isConfirming ? (
                      <>
                        <button
                          type="button"
                          className="btn btn-danger"
                          style={{ padding: "4px 9px", fontSize: 11.5, whiteSpace: "nowrap" }}
                          disabled={isDeleting}
                          onClick={() => handleDeleteDataset(ds.id)}
                        >
                          {isDeleting ? "Ejecting…" : "Confirm Eject"}
                        </button>
                        <button
                          type="button"
                          autoFocus
                          className="btn"
                          style={{ padding: "4px 8px", fontSize: 11.5, whiteSpace: "nowrap" }}
                          disabled={isDeleting}
                          onClick={() => {
                            setConfirmDeleteId(null);
                            requestAnimationFrame(() => {
                              ejectBtnRefs.current.get(ds.id)?.focus();
                            });
                          }}
                        >
                          Cancel
                        </button>
                      </>
                    ) : (
                      <button
                        ref={(el) => {
                          if (el) {
                            ejectBtnRefs.current.set(ds.id, el);
                          } else {
                            ejectBtnRefs.current.delete(ds.id);
                          }
                        }}
                        type="button"
                        className="btn btn-danger"
                        style={{
                          padding: "5px 9px",
                          fontSize: 11.5,
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 5,
                          whiteSpace: "nowrap",
                        }}
                        onClick={() => setConfirmDeleteId(ds.id)}
                        title="Eject / remove dataset from Personal Store"
                      >
                        <Trash2 size={13} aria-hidden="true" /> Eject
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Row 2: Hybrid Enrichment Runner & API Keys */}
      <div className="grid-2">
        <div className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">
                <Sparkles size={15} color="var(--accent)" /> Open Metadata Enrichment
              </h3>
              <p className="card-sub">
                Powered by the bundled CC0 Open Catalog + on-demand MusicBrainz &amp; ListenBrainz lookups cached locally in Runtime Cache
              </p>
            </div>
            {enrichment && (
              <span className={`pill ${enrichment.running ? "pill-emerald" : ""}`}>
                {enrichment.status}
              </span>
            )}
          </div>

          {enrichment && (
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))",
                gap: 8,
                marginBottom: 14,
              }}
            >
              <div className="kpi-card" style={{ padding: 10 }}>
                <div className="kpi-label">Tagged Artists</div>
                <div className="kpi-value" style={{ fontSize: 18 }}>
                  {enrichment.cache.tagged_artists.toLocaleString()}
                </div>
                <div className="kpi-meta">of {enrichment.cache.total_artists.toLocaleString()}</div>
              </div>
              <div className="kpi-card" style={{ padding: 10 }}>
                <div className="kpi-label">Pop Scored</div>
                <div className="kpi-value" style={{ fontSize: 18 }}>
                  {(enrichment.cache.scored_artists ?? 0).toLocaleString()}
                </div>
                <div className="kpi-meta">uniqueness ready</div>
              </div>
              <div className="kpi-card" style={{ padding: 10 }}>
                <div className="kpi-label">Enriched Tracks</div>
                <div className="kpi-value" style={{ fontSize: 18 }}>
                  {enrichment.cache.enriched_tracks.toLocaleString()}
                </div>
                <div className="kpi-meta">release yr + pop</div>
              </div>
              <div className="kpi-card" style={{ padding: 10 }}>
                <div className="kpi-label">Open Catalog</div>
                <div className="kpi-value" style={{ fontSize: 18 }}>
                  {(enrichment.cache.open_catalog_artists ?? 0).toLocaleString()}
                </div>
                <div className="kpi-meta">
                  CC0 seeded (+{(enrichment.cache.runtime_cached_artists ?? 0).toLocaleString()} cached)
                </div>
              </div>
            </div>
          )}

          <div style={{ display: "flex", flexDirection: "column", gap: 10, fontSize: 12.5 }}>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 14 }}>
              <Tooltip content="Free CC0 open music encyclopedia providing artist subgenres, MBIDs, bio facts, and track release years/durations for items absent from the Open Catalog.">
                <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                  <input type="checkbox" checked={useMusicBrainz} onChange={(e) => setUseMusicBrainz(e.target.checked)} />
                  MusicBrainz <span style={{ color: "var(--accent)", fontSize: 11 }}>(CC0 genres, bios &amp; tracks)</span>
                </label>
              </Tooltip>

              <Tooltip content="Free CC0 global listener & listen counts mapped to a 1–100 popularity scale for Uniqueness Scores & Hidden Gems.">
                <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                  <input type="checkbox" checked={useListenBrainz} onChange={(e) => setUseListenBrainz(e.target.checked)} />
                  ListenBrainz <span style={{ color: "var(--accent-cyan)", fontSize: 11 }}>(CC0 artist &amp; track popularity)</span>
                </label>
              </Tooltip>

              <Tooltip content="Re-query artists that previously returned no genre tags (useful after adding a Last.fm key or taxonomy improvements).">
                <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                  <input type="checkbox" checked={retryUntagged} onChange={(e) => setRetryUntagged(e.target.checked)} />
                  Retry untagged artists
                  {(enrichment?.cache.untagged_attempted ?? 0) > 0 && (
                    <span className="mono" style={{ color: "var(--text-muted)", fontSize: 11 }}>
                      ({enrichment?.cache.untagged_attempted})
                    </span>
                  )}
                </label>
              </Tooltip>
            </div>

            <div style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
              {settings?.lastfm_api_key.configured || enrichment?.lastfm_fallback_available ? (
                <>
                  <span style={{ color: "var(--accent)", fontWeight: 600 }}>Last.fm fallback active:</span>{" "}
                  artists without MusicBrainz genre tags automatically query Last.fm top tags. Live Spotify artists are prioritized first.
                </>
              ) : (
                <>
                  Live Spotify artists are prioritized first. Add an optional Last.fm API key below to auto-fill genres when MusicBrainz has no tags.
                </>
              )}
            </div>

            <div style={{ display: "flex", flexWrap: "wrap", gap: 18, alignItems: "center", color: "var(--text-secondary)" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
                <span style={{ display: "inline-flex", alignItems: "center" }}>
                  Max artists/run:
                  <InfoTip content="Caps how many unseeded artists are enriched via MusicBrainz/ListenBrainz in a single batch (prioritizing your most-played artists first)." />
                </span>
                <input
                  type="range"
                  min={25}
                  max={600}
                  step={25}
                  value={maxArtists}
                  onChange={(e) => setMaxArtists(Number(e.target.value))}
                  style={{ width: 95 }}
                />
                <span className="mono" style={{ color: "var(--text-primary)" }}>{maxArtists}</span>
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
                <span style={{ display: "inline-flex", alignItems: "center" }}>
                  Max tracks/run:
                  <InfoTip content="Caps how many uncached tracks are queried from MusicBrainz + ListenBrainz for release years, durations, and popularity in one run." />
                </span>
                <input
                  type="range"
                  min={0}
                  max={600}
                  step={25}
                  value={maxTracks}
                  onChange={(e) => setMaxTracks(Number(e.target.value))}
                  style={{ width: 95 }}
                />
                <span className="mono" style={{ color: "var(--text-primary)" }}>{maxTracks}</span>
              </div>
            </div>

            {enrichment && (enrichment.running || enrichment.message) && (
              <div
                style={{
                  padding: "10px 12px",
                  borderRadius: 10,
                  background: "rgba(255,255,255,0.03)",
                  border: "1px solid var(--border-subtle)",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, marginBottom: 6 }}>
                  <span>{enrichment.message}</span>
                  {enrichment.running && enrichment.total > 0 && <span className="mono">{pct}%</span>}
                </div>
                {enrichment.running && (
                  <div className="progress-track">
                    <div className="progress-fill" style={{ width: `${pct}%` }} />
                  </div>
                )}
              </div>
            )}

            <div style={{ display: "flex", gap: 10, marginTop: 4 }}>
              {enrichment?.running ? (
                <button className="btn btn-danger" onClick={handleStopEnrichment}>
                  <Square size={13} /> Stop Enrichment
                </button>
              ) : (
                <button
                  className="btn btn-primary"
                  onClick={handleStartEnrichment}
                  disabled={activeDatasetId === null && !spotifyStatus?.connected}
                  title={
                    activeDatasetId === null && !spotifyStatus?.connected
                      ? "Load a dataset or connect Spotify first to enrich artists & tracks"
                      : undefined
                  }
                >
                  <Play size={13} /> Run Open Enrichment
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">
                <KeyRound size={15} color="var(--accent-amber)" /> API Credentials (Optional)
              </h3>
              <p className="card-sub">
                {hostedMode && !isHostedAdmin
                  ? "Host-level API credentials are managed by the host admin in Hosted Mode. Your Personal Store, exports, and Spotify tokens remain isolated to your account."
                  : "Stored strictly in your private Personal Store. Spotify credentials are only needed for optional Live Spotify OAuth mode; Last.fm is optional for Recommendations & Entity Drawer bios."}
              </p>
            </div>
          </div>

          {hostedMode && !isHostedAdmin ? (
            <div className="hosted-creds-list">
              <div className="hosted-creds-row">
                <span>Spotify App Client ID</span>
                <span className={settings?.spotify_client_id.configured ? "hosted-creds-ok" : "hosted-creds-muted"}>
                  {settings?.spotify_client_id.configured ? "Configured by host" : "Not configured"}
                </span>
              </div>
              <div className="hosted-creds-row">
                <span>Last.fm API Key</span>
                <span className={settings?.lastfm_api_key.configured ? "hosted-creds-ok" : "hosted-creds-muted"}>
                  {settings?.lastfm_api_key.configured ? "Configured by host" : "Optional (not set)"}
                </span>
              </div>
            </div>
          ) : (
          <form onSubmit={handleSaveKeys} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div>
              <label
                htmlFor="settings-sp-id"
                style={{ fontSize: "var(--text-xs)", color: "var(--ink-secondary)", display: "flex", justifyContent: "space-between", marginBottom: 4 }}
              >
                <span>Spotify Client ID</span>
                {settings?.spotify_client_id.configured && (
                  <span style={{ color: "var(--accent)", display: "flex", alignItems: "center", gap: 4 }}>
                    <CheckCircle2 size={11} aria-hidden="true" /> Saved ({settings.spotify_client_id.preview})
                  </span>
                )}
              </label>
              <input
                id="settings-sp-id"
                className="input mono"
                style={{ width: "100%" }}
                placeholder="Paste Spotify Client ID…"
                value={spId}
                onChange={(e) => setSpId(e.target.value)}
              />
            </div>

            <div>
              <label
                htmlFor="settings-sp-secret"
                style={{ fontSize: "var(--text-xs)", color: "var(--ink-secondary)", display: "flex", justifyContent: "space-between", marginBottom: 4 }}
              >
                <span>Spotify Client Secret</span>
                {settings?.spotify_client_secret.configured && (
                  <span style={{ color: "var(--accent)", display: "flex", alignItems: "center", gap: 4 }}>
                    <CheckCircle2 size={11} aria-hidden="true" /> Saved ({settings.spotify_client_secret.preview})
                  </span>
                )}
              </label>
              <input
                id="settings-sp-secret"
                type="password"
                className="input mono"
                style={{ width: "100%" }}
                placeholder="Paste Spotify Client Secret…"
                value={spSecret}
                onChange={(e) => setSpSecret(e.target.value)}
              />
            </div>

            <div>
              <label
                htmlFor="settings-lfm-key"
                style={{ fontSize: "var(--text-xs)", color: "var(--ink-secondary)", display: "flex", justifyContent: "space-between", marginBottom: 4 }}
              >
                <span>Last.fm API Key</span>
                {settings?.lastfm_api_key.configured && (
                  <span style={{ color: "var(--accent)", display: "flex", alignItems: "center", gap: 4 }}>
                    <CheckCircle2 size={11} aria-hidden="true" /> Saved ({settings.lastfm_api_key.preview})
                  </span>
                )}
              </label>
              <input
                id="settings-lfm-key"
                className="input mono"
                style={{ width: "100%" }}
                placeholder="Paste Last.fm API Key…"
                value={lfmKey}
                onChange={(e) => setLfmKey(e.target.value)}
              />
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 4 }}>
              <button type="submit" className="btn">
                Save Keys Locally
              </button>
              {settingsSavedMsg && <span role="status" style={{ fontSize: "var(--text-xs)", color: "var(--accent)" }}>{settingsSavedMsg}</span>}
            </div>
          </form>
          )}
        </div>
      </div>

      {/* Row 3: Editable Genre Taxonomy Mapping */}
      {taxonomy && (
        <div className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">
                <Tags size={15} color="#a855f7" /> Editable Genre Taxonomy & Artist Overrides
              </h3>
              <p className="card-sub">
                Persisted to <code className="mono">data/genre_overrides.json</code> — customize how raw tags or specific artists roll up into broad genres
              </p>
            </div>
            {taxonomyMsg && <span className="pill pill-emerald">{taxonomyMsg}</span>}
          </div>

          <form
            onSubmit={handleAddTagRule}
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: 8,
              alignItems: "center",
              marginBottom: 14,
              padding: "10px 12px",
              borderRadius: 10,
              background: "rgba(255,255,255,0.025)",
            }}
          >
            <span style={{ fontSize: 12, color: "var(--text-secondary)" }}>Add tag rule:</span>
            <input
              className="input"
              placeholder='Raw tag (e.g. "math rock")'
              value={newTagRaw}
              onChange={(e) => setNewTagRaw(e.target.value)}
              style={{ width: 200 }}
            />
            <span style={{ color: "var(--text-muted)" }}>→</span>
            <select className="select" value={newTagBroad} onChange={(e) => setNewTagBroad(e.target.value)}>
              {taxonomy.broad_genres.map((bg) => (
                <option key={bg} value={bg}>
                  {bg}
                </option>
              ))}
            </select>
            <button type="submit" className="btn">
              <Plus size={13} /> Save Rule
            </button>
          </form>

          <div style={{ maxHeight: 360, overflowY: "auto" }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Top Artists</th>
                  <th style={{ textAlign: "right" }}>Plays</th>
                  <th>Raw Subgenres</th>
                  <th>Source</th>
                  <th>Broad Genre Override</th>
                </tr>
              </thead>
              <tbody>
                {taxonomy.artists.slice(0, 50).map((a) => {
                  const hasOverride = Boolean(taxonomy.overrides.artist_overrides[a.artist_key]);
                  return (
                    <tr key={a.artist_key}>
                      <td style={{ fontWeight: 500 }}>{a.artist_name}</td>
                      <td className="mono" style={{ textAlign: "right", color: "var(--text-secondary)" }}>
                        {a.plays.toLocaleString()}
                      </td>
                      <td>
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                          {a.raw_genres.slice(0, 4).map((t) => (
                            <span key={t} className="pill" style={{ fontSize: 10.5, padding: "2px 7px" }}>
                              {t}
                            </span>
                          ))}
                          {a.raw_genres.length === 0 && (
                            <span style={{ fontSize: 11.5, color: "var(--text-muted)" }}>—</span>
                          )}
                        </div>
                      </td>
                      <td className="mono" style={{ fontSize: 11, color: "var(--text-muted)" }}>
                        {a.source || "pending"}
                      </td>
                      <td>
                        <select
                          className="select"
                          value={hasOverride ? taxonomy.overrides.artist_overrides[a.artist_key][0] : a.primary_broad_genre === "Unclassified" ? "" : a.primary_broad_genre}
                          onChange={(e) => handleArtistOverride(a.artist_key, e.target.value)}
                          style={{
                            borderColor:
                              a.primary_broad_genre !== "Unclassified"
                                ? `${colorForGenre(a.primary_broad_genre)}66`
                                : undefined,
                          }}
                        >
                          <option value="">Auto ({a.primary_broad_genre})</option>
                          {taxonomy.broad_genres.map((bg) => (
                            <option key={bg} value={bg}>
                              {bg}
                            </option>
                          ))}
                        </select>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
