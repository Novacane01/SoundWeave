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
  activeDatasetId: number;
  enrichment: EnrichmentStatus | null;
  spotifyStatus: SpotifyConnectionStatus | null;
  spotifyAuthNotice: SpotifyAuthNotice | null;
  onDismissSpotifyNotice: () => void;
  onSpotifyStatusChanged: (next: SpotifyConnectionStatus) => void;
  onRefreshSpotifyStatus: () => void;
  onSelectDataset: (id: number) => void;
  onDatasetsChanged: (selectId?: number) => void;
  onRefreshEnrichment: () => void;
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
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [uploadName, setUploadName] = useState("");
  const [uploading, setUploading] = useState(false);
  const [uploadMsg, setUploadMsg] = useState<string | null>(null);

  // API Settings
  const [settings, setSettings] = useState<PublicSettings | null>(null);
  const [spId, setSpId] = useState("");
  const [spSecret, setSpSecret] = useState("");
  const [lfmKey, setLfmKey] = useState("");
  const [settingsSavedMsg, setSettingsSavedMsg] = useState<string | null>(null);

  // Enrichment controls
  const [useSpotify, setUseSpotify] = useState(true);
  const [useLastfm, setUseLastfm] = useState(true);
  const [useMusicBrainz, setUseMusicBrainz] = useState(true);
  const [useItunes, setUseItunes] = useState(true);
  const [useDeezer, setUseDeezer] = useState(true);
  const [maxArtists, setMaxArtists] = useState(100);
  const [maxTracks, setMaxTracks] = useState(300);

  // Genre taxonomy & overrides
  const [taxonomy, setTaxonomy] = useState<TaxonomyResponse | null>(null);
  const [newTagRaw, setNewTagRaw] = useState("");
  const [newTagBroad, setNewTagBroad] = useState("Indie & Alternative");
  const [taxonomyMsg, setTaxonomyMsg] = useState<string | null>(null);

  useEffect(() => {
    api.getSettings().then((r) => setSettings(r.settings));
  }, []);

  useEffect(() => {
    api.getTaxonomy(activeDatasetId).then(setTaxonomy);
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
      setUploadMsg(
        `Imported "${res.dataset.name}" — ${res.dataset.total_rows.toLocaleString()} streams ready!`
      );
      onDatasetsChanged(res.dataset.id);
    } catch (err: unknown) {
      setUploadMsg(`Import failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setUploading(false);
    }
  };

  const handleDeleteDataset = async (id: number) => {
    if (datasets.length <= 1) return;
    await api.deleteDataset(id);
    onDatasetsChanged();
  };

  const handleSaveKeys = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload: Record<string, string> = {};
    if (spId.trim()) payload.spotify_client_id = spId.trim();
    if (spSecret.trim()) payload.spotify_client_secret = spSecret.trim();
    if (lfmKey.trim()) payload.lastfm_api_key = lfmKey.trim();
    const res = await api.saveSettings(payload);
    setSettings(res.settings);
    onRefreshSpotifyStatus();
    setSpId("");
    setSpSecret("");
    setLfmKey("");
    setSettingsSavedMsg("Credentials saved locally in SQLite.");
    setTimeout(() => setSettingsSavedMsg(null), 3500);
  };

  const handleStartEnrichment = async () => {
    const providers: string[] = [];
    if (useSpotify) providers.push("spotify");
    if (useLastfm) providers.push("lastfm");
    if (useMusicBrainz) providers.push("musicbrainz");
    if (useItunes) providers.push("itunes");
    if (useDeezer) providers.push("deezer");
    if (providers.length === 0) return;
    await api.startEnrichment({
      dataset_id: activeDatasetId,
      providers,
      max_artists: maxArtists,
      max_tracks: maxTracks,
    });
    onRefreshEnrichment();
  };

  const handleStopEnrichment = async () => {
    await api.stopEnrichment();
    onRefreshEnrichment();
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
    await api.saveTaxonomy(nextOverrides);
    const refreshed = await api.getTaxonomy(activeDatasetId);
    setTaxonomy(refreshed);
    onRefreshEnrichment();
    setTaxonomyMsg(`Updated genre mapping for "${artistKey}" and recomputed database.`);
    setTimeout(() => setTaxonomyMsg(null), 3000);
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
    await api.saveTaxonomy(nextOverrides);
    const refreshed = await api.getTaxonomy(activeDatasetId);
    setTaxonomy(refreshed);
    setNewTagRaw("");
    onRefreshEnrichment();
    setTaxonomyMsg(`Mapped tag "${newTagRaw.trim()}" → ${newTagBroad}.`);
    setTimeout(() => setTaxonomyMsg(null), 3000);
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
      />

      {/* Row 1: Drag-and-Drop Importer + Loaded Datasets */}
      <div className="grid-2">
        <div className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">
                <Upload size={15} color="#1ed760" /> Drag & Drop Spotify Export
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
            onClick={() => fileInputRef.current?.click()}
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
            <Upload size={26} color="#1ed760" style={{ marginBottom: 8 }} />
            <div style={{ fontWeight: 600, fontSize: 13.5 }}>
              {uploading ? "Ingesting streaming history into SQLite..." : "Drop .zip or Streaming_History_*.json files here"}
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

          {uploadMsg && (
            <div style={{ marginTop: 10, fontSize: 12.5, color: "var(--accent-emerald)" }}>{uploadMsg}</div>
          )}
        </div>

        <div className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">
                <Database size={15} color="#38bdf8" /> Loaded Datasets
              </h3>
              <p className="card-sub">Switch active dataset or remove imported profiles</p>
            </div>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {datasets.map((ds) => {
              const active = ds.id === activeDatasetId;
              return (
                <div
                  key={ds.id}
                  onClick={() => onSelectDataset(ds.id)}
                  style={{
                    padding: "11px 13px",
                    borderRadius: 10,
                    background: active ? "rgba(30,215,96,0.08)" : "rgba(255,255,255,0.03)",
                    border: active ? "1px solid rgba(30,215,96,0.38)" : "1px solid var(--border-subtle)",
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 10,
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 13.5, display: "flex", alignItems: "center", gap: 8 }}>
                      {ds.name}
                      {active && <span className="pill pill-emerald">Active</span>}
                    </div>
                    <div style={{ fontSize: 11.5, color: "var(--text-muted)", marginTop: 3 }}>
                      <span className="mono">{ds.total_rows.toLocaleString()}</span> total rows ·{" "}
                      <span className="mono">{ds.music_rows.toLocaleString()}</span> music ·{" "}
                      <span className="mono">
                        {ds.min_ts?.slice(0, 10)} → {ds.max_ts?.slice(0, 10)}
                      </span>
                    </div>
                  </div>
                  {datasets.length > 1 && (
                    <button
                      className="btn btn-danger"
                      style={{ padding: 6 }}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteDataset(ds.id);
                      }}
                      title="Delete dataset"
                    >
                      <Trash2 size={13} />
                    </button>
                  )}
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
                <Sparkles size={15} color="#1ed760" /> Hybrid Metadata Enrichment
              </h3>
              <p className="card-sub">
                Prioritizes your most-played artists & tracks first into a shared local SQLite cache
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
                gridTemplateColumns: "repeat(4, 1fr)",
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
                <div className="kpi-meta">art + release yr</div>
              </div>
              <div className="kpi-card" style={{ padding: 10 }}>
                <div className="kpi-label">Artist Art</div>
                <div className="kpi-value" style={{ fontSize: 18 }}>
                  {enrichment.cache.artists_with_art.toLocaleString()}
                </div>
                <div className="kpi-meta">cached images</div>
              </div>
            </div>
          )}

          <div style={{ display: "flex", flexDirection: "column", gap: 10, fontSize: 12.5 }}>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 14 }}>
              <Tooltip content="Fetches artist portraits, album artwork, track durations, and release years (requires Spotify API keys below).">
                <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                  <input type="checkbox" checked={useSpotify} onChange={(e) => setUseSpotify(e.target.checked)} />
                  Spotify Web API{" "}
                  <span style={{ color: settings?.spotify_client_id.configured ? "#1ed760" : "var(--text-muted)", fontSize: 11 }}>
                    ({settings?.spotify_client_id.configured ? "key ready" : "needs key"})
                  </span>
                </label>
              </Tooltip>

              <Tooltip content="Fetches rich community-curated subgenre tags for artists (requires optional Last.fm API key below).">
                <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                  <input type="checkbox" checked={useLastfm} onChange={(e) => setUseLastfm(e.target.checked)} />
                  Last.fm{" "}
                  <span style={{ color: settings?.lastfm_api_key.configured ? "#1ed760" : "var(--text-muted)", fontSize: 11 }}>
                    ({settings?.lastfm_api_key.configured ? "key ready" : "needs key"})
                  </span>
                </label>
              </Tooltip>

              <Tooltip content="Free, no-key open music encyclopedia providing granular subgenre tags for artists.">
                <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                  <input type="checkbox" checked={useMusicBrainz} onChange={(e) => setUseMusicBrainz(e.target.checked)} />
                  MusicBrainz <span style={{ color: "#1ed760", fontSize: 11 }}>(free subgenres)</span>
                </label>
              </Tooltip>

              <Tooltip content="Free, fast Apple iTunes Catalog lookup to quickly fill primary broad genres for untagged artists.">
                <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                  <input type="checkbox" checked={useItunes} onChange={(e) => setUseItunes(e.target.checked)} />
                  iTunes Catalog <span style={{ color: "#1ed760", fontSize: 11 }}>(free, fast genre fill)</span>
                </label>
              </Tooltip>

              <Tooltip content="Free, no-key Deezer public fan counts mapped to a 1–100 global popularity index — powers Uniqueness Scores & Hidden Gems for both static and live data.">
                <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                  <input type="checkbox" checked={useDeezer} onChange={(e) => setUseDeezer(e.target.checked)} />
                  Deezer Popularity <span style={{ color: "#38bdf8", fontSize: 11 }}>(free, uniqueness scores)</span>
                </label>
              </Tooltip>
            </div>

            <div style={{ display: "flex", flexWrap: "wrap", gap: 18, alignItems: "center", color: "var(--text-secondary)" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
                <span style={{ display: "inline-flex", alignItems: "center" }}>
                  Max artists/run:
                  <InfoTip content="Caps how many uncached artists are enriched in a single batch (prioritizing your most-played artists first). Re-run anytime to continue." />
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
                  Max Spotify tracks:
                  <InfoTip content="Caps how many uncached tracks are queried from the Spotify Web API for album art and release years in one run." />
                </span>
                <input
                  type="range"
                  min={50}
                  max={1500}
                  step={50}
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
                <button className="btn btn-primary" onClick={handleStartEnrichment}>
                  <Play size={13} /> Run Hybrid Enrichment
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">
                <KeyRound size={15} color="#facc15" /> API Credentials (Optional)
              </h3>
              <p className="card-sub">
                Stored strictly in your local SQLite DB. Spotify fetches album art, artist portraits, durations & release years (Dev Mode omits genres, so MusicBrainz, iTunes & optional Last.fm fill genres automatically).
              </p>
            </div>
          </div>

          <form onSubmit={handleSaveKeys} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div>
              <label style={{ fontSize: 11.5, color: "var(--text-secondary)", display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                <span>Spotify Client ID</span>
                {settings?.spotify_client_id.configured && (
                  <span style={{ color: "#1ed760", display: "flex", alignItems: "center", gap: 4 }}>
                    <CheckCircle2 size={11} /> Saved ({settings.spotify_client_id.preview})
                  </span>
                )}
              </label>
              <input
                className="input mono"
                style={{ width: "100%" }}
                placeholder="Paste Spotify Client ID..."
                value={spId}
                onChange={(e) => setSpId(e.target.value)}
              />
            </div>

            <div>
              <label style={{ fontSize: 11.5, color: "var(--text-secondary)", display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                <span>Spotify Client Secret</span>
                {settings?.spotify_client_secret.configured && (
                  <span style={{ color: "#1ed760", display: "flex", alignItems: "center", gap: 4 }}>
                    <CheckCircle2 size={11} /> Saved ({settings.spotify_client_secret.preview})
                  </span>
                )}
              </label>
              <input
                type="password"
                className="input mono"
                style={{ width: "100%" }}
                placeholder="Paste Spotify Client Secret..."
                value={spSecret}
                onChange={(e) => setSpSecret(e.target.value)}
              />
            </div>

            <div>
              <label style={{ fontSize: 11.5, color: "var(--text-secondary)", display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                <span>Last.fm API Key</span>
                {settings?.lastfm_api_key.configured && (
                  <span style={{ color: "#1ed760", display: "flex", alignItems: "center", gap: 4 }}>
                    <CheckCircle2 size={11} /> Saved ({settings.lastfm_api_key.preview})
                  </span>
                )}
              </label>
              <input
                className="input mono"
                style={{ width: "100%" }}
                placeholder="Paste Last.fm API Key..."
                value={lfmKey}
                onChange={(e) => setLfmKey(e.target.value)}
              />
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 4 }}>
              <button type="submit" className="btn btn-primary">
                Save Keys Locally
              </button>
              {settingsSavedMsg && <span style={{ fontSize: 12, color: "var(--accent-emerald)" }}>{settingsSavedMsg}</span>}
            </div>
          </form>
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
