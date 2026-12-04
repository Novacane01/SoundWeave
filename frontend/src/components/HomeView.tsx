import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  Clock,
  Compass,
  Disc3,
  ExternalLink,
  History,
  Music2,
  Radio,
  RefreshCw,
  Sparkles,
  User,
} from "lucide-react";
import { api, LISTENING_CACHE_TTL_MS } from "../api";
import { colorForGenre } from "../colors";
import type {
  Dataset,
  HomeRecentResponse,
  ListeningSourceMode,
  SpotifyConnectionStatus,
} from "../types";
import type { SelectedEntity } from "./EntityDrawer";
import { InfoTip, Tooltip } from "./Tooltip";

interface HomeViewProps {
  activeDataset: Dataset;
  spotifyStatus: SpotifyConnectionStatus | null;
  listeningSource: ListeningSourceMode;
  onChangeListeningSource: (mode: ListeningSourceMode) => void;
  isActive: boolean;
  cacheEpoch: number;
  onInspect: (entity: SelectedEntity) => void;
  onGoToRecommendations: () => void;
  onGoToConnect: () => void;
}

function formatRelativeTime(iso: string): string {
  try {
    const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
    if (diffSec < 60) return "just now";
    const mins = Math.floor(diffSec / 60);
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    const days = Math.floor(hrs / 24);
    if (days < 7) return `${days}d ago`;
    return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: days > 300 ? "numeric" : undefined });
  } catch {
    return iso;
  }
}

function formatDuration(ms: number | null): string {
  if (!ms || ms <= 0) return "—";
  const totalSec = Math.round(ms / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${s < 10 ? "0" : ""}${s}`;
}

export const HomeView: React.FC<HomeViewProps> = ({
  activeDataset,
  spotifyStatus,
  listeningSource,
  onChangeListeningSource,
  isActive,
  cacheEpoch,
  onInspect,
  onGoToRecommendations,
  onGoToConnect,
}) => {
  const [data, setData] = useState<HomeRecentResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const lastFetchedRef = useRef<{ key: string; fetchedAtMs: number } | null>(null);

  const isConnected = Boolean(spotifyStatus?.connected);
  const selectedSource: "live" | "export" =
    listeningSource === "export" ? "export" : isConnected ? "live" : "export";
  const isBusy = loading || refreshing;

  const currentKey = JSON.stringify({
    datasetId: activeDataset.id,
    listeningSource,
    isConnected,
    cacheEpoch,
  });

  const loadHome = useCallback(
    async (forceRefresh = false) => {
      if (forceRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError(null);
      try {
        const res = await api.getHomeRecent({
          datasetId: activeDataset.id,
          source: listeningSource,
          refresh: forceRefresh,
        });
        setData(res);
        const now = Date.now();
        let fetchedAtMs = now;
        if (res.from_cache && res.fetched_at) {
          const parsed = Date.parse(res.fetched_at);
          if (Number.isFinite(parsed) && parsed <= now && now - parsed < LISTENING_CACHE_TTL_MS - 1000) {
            fetchedAtMs = parsed;
          }
        }
        lastFetchedRef.current = { key: currentKey, fetchedAtMs };
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : "Could not load recent listening.");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [activeDataset.id, listeningSource, currentKey]
  );

  useEffect(() => {
    if (!isActive) return;
    const last = lastFetchedRef.current;
    if (last && last.key === currentKey && Date.now() - last.fetchedAtMs < LISTENING_CACHE_TTL_MS) {
      return;
    }
    loadHome(false);
  }, [isActive, currentKey, loadHome]);

  const effectiveSource = selectedSource;

  if (loading && !data) {
    return (
      <div className="loading-state" style={{ flexDirection: "column", gap: 10, minHeight: 280 }}>
        <Radio size={22} color="#1ed760" />
        <span>Loading your recent listening home...</span>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="card" style={{ borderColor: "rgba(251,113,133,0.35)" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
          <span style={{ color: "#fda4af", fontSize: 13 }}>{error}</span>
          <button className="btn btn-primary" onClick={() => loadHome(true)}>
            <RefreshCw size={13} /> Retry
          </button>
        </div>
      </div>
    );
  }

  const lastPlayed = data?.last_played || null;
  const lastAlbum = data?.last_album || null;
  const recentAlbums = data?.recent_albums || [];
  const recentArtists = data?.recent_artists || [];
  const recentPlays = data?.recent_plays || [];
  const vibe = data?.current_vibe;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      {/* Top Header & Source Switcher */}
      <div
        className="card"
        style={{
          padding: "14px 18px",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 12,
          borderColor:
            effectiveSource === "live"
              ? "rgba(30,215,96,0.28)"
              : "var(--border-subtle)",
          background:
            effectiveSource === "live"
              ? "linear-gradient(90deg, rgba(30,215,96,0.08), rgba(18,24,33,0.88) 45%)"
              : "var(--bg-card)",
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <h2
              style={{
                margin: 0,
                fontFamily: "var(--font-display)",
                fontSize: 20,
                fontWeight: 700,
                letterSpacing: "-0.02em",
              }}
            >
              Jump Back In
            </h2>
            {effectiveSource === "live" ? (
              <span className="pill pill-emerald">
                <span className="live-dot" />
                Live Spotify{data?.account?.display_name ? ` · ${data.account.display_name}` : ""}
              </span>
            ) : (
              <span className="pill">
                Static Export · {data?.dataset_name || activeDataset.name}
              </span>
            )}
          </div>
          <span style={{ fontSize: 12, color: "var(--text-muted)" }}>
            {data?.date_range_label || "Your latest listening activity"}
            {data?.fetched_at ? ` · Updated ${formatRelativeTime(data.fetched_at)}` : ""}
          </span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <div className="seg-control">
            <button
              className={`seg-btn ${effectiveSource === "live" ? "active" : ""}`}
              onClick={() => {
                if (!isConnected) {
                  onGoToConnect();
                } else {
                  onChangeListeningSource("live");
                }
              }}
              title={isConnected ? "Show live recent plays from Spotify" : "Connect Spotify to enable Live Recent"}
            >
              Live Recent {!isConnected && "· Connect"}
            </button>
            <button
              className={`seg-btn ${effectiveSource === "export" ? "active" : ""}`}
              onClick={() => onChangeListeningSource("export")}
              title="Show the most recent listening from your active static export"
            >
              Static Export
            </button>
          </div>

          <button
            className="btn"
            onClick={() => loadHome(true)}
            disabled={isBusy}
            title="Sync fresh recent listening now (auto-refreshes every 5 min)"
          >
            <RefreshCw size={13} className={isBusy ? "spin" : undefined} />
            {isBusy ? "Loading..." : "Refresh"}
          </button>
        </div>
        {isBusy && (
          <div style={{ width: "100%", display: "flex", flexDirection: "column", gap: 8, marginTop: 4 }}>
            <div className="loading-bar-track">
              <div className="loading-bar-fill" />
            </div>
            <div className="updating-banner">
              <RefreshCw size={13} className="spin" />
              <span>
                {selectedSource === "live"
                  ? "Syncing Live Spotify recent plays, albums & artwork..."
                  : `Loading recent listening from ${activeDataset.name}...`}
              </span>
            </div>
          </div>
        )}
      </div>

      <div
        className={isBusy ? "content-updating" : undefined}
        style={{ display: "flex", flexDirection: "column", gap: 18 }}
      >
      {/* Jump Back In Hero: Last Played Track + Last Album */}
      <div className="grid-2">
        {/* Last Played / Currently Playing */}
        <div
          className="card"
          style={{
            background:
              "linear-gradient(135deg, rgba(30,215,96,0.09) 0%, rgba(18,24,33,0.92) 55%)",
            borderColor: lastPlayed?.is_playing
              ? "rgba(30,215,96,0.45)"
              : "var(--border-subtle)",
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
            gap: 14,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <span className={lastPlayed?.is_playing ? "pill pill-emerald" : "pill"}>
              {lastPlayed?.is_playing ? (
                <>
                  <span className="live-dot" /> Now Playing
                </>
              ) : (
                <>
                  <Music2 size={11} /> Last Played Track
                </>
              )}
            </span>
            {lastPlayed && (
              <span className="mono" style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                {lastPlayed.is_playing ? "Live" : formatRelativeTime(lastPlayed.played_at)}
              </span>
            )}
          </div>

          {lastPlayed ? (
            <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
              {lastPlayed.image_url ? (
                <img
                  src={lastPlayed.image_url}
                  alt={lastPlayed.track_name}
                  style={{
                    width: 96,
                    height: 96,
                    borderRadius: 12,
                    objectFit: "cover",
                    flexShrink: 0,
                    boxShadow: "0 8px 24px rgba(0,0,0,0.45)",
                  }}
                />
              ) : (
                <div
                  style={{
                    width: 96,
                    height: 96,
                    borderRadius: 12,
                    background: "var(--bg-elevated)",
                    display: "grid",
                    placeItems: "center",
                    fontSize: 28,
                    fontWeight: 700,
                    color: "var(--text-secondary)",
                    flexShrink: 0,
                  }}
                >
                  {lastPlayed.track_name.slice(0, 1).toUpperCase()}
                </div>
              )}

              <div style={{ minWidth: 0, flex: 1, display: "flex", flexDirection: "column", gap: 5 }}>
                <div
                  className="clamp-2"
                  style={{
                    fontFamily: "var(--font-display)",
                    fontSize: 19,
                    fontWeight: 700,
                    lineHeight: 1.2,
                  }}
                >
                  {lastPlayed.track_name}
                </div>
                <div className="clamp-1" style={{ fontSize: 13.5, color: "var(--text-secondary)" }}>
                  {lastPlayed.artist_name}
                  {lastPlayed.album_name ? ` · ${lastPlayed.album_name}` : ""}
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 4, flexWrap: "wrap" }}>
                  {lastPlayed.primary_genre && lastPlayed.primary_genre !== "Unclassified" && (
                    <span
                      className="pill"
                      style={{
                        borderColor: `${colorForGenre(lastPlayed.primary_genre)}55`,
                        color: colorForGenre(lastPlayed.primary_genre),
                      }}
                    >
                      {lastPlayed.primary_genre}
                    </span>
                  )}
                  <a
                    href={lastPlayed.spotify_url}
                    target="_blank"
                    rel="noreferrer"
                    className="btn"
                    style={{ padding: "4px 10px", fontSize: 11.5, textDecoration: "none" }}
                  >
                    <ExternalLink size={12} /> Open in Spotify
                  </a>
                  {lastPlayed.in_static_dataset && lastPlayed.track_key && (
                    <button
                      className="btn"
                      style={{ padding: "4px 10px", fontSize: 11.5 }}
                      onClick={() => onInspect({ type: "track", key: lastPlayed.track_key! })}
                    >
                      History
                    </button>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div style={{ color: "var(--text-muted)", fontSize: 13, padding: "18px 0" }}>
              No recent plays found yet. Play a track on Spotify or load a dataset export.
            </div>
          )}
        </div>

        {/* Last Album Played */}
        <div
          className="card"
          style={{
            background:
              "linear-gradient(135deg, rgba(56,189,248,0.08) 0%, rgba(18,24,33,0.92) 55%)",
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
            gap: 14,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <span className="pill" style={{ color: "#38bdf8", borderColor: "rgba(56,189,248,0.3)" }}>
              <Disc3 size={11} /> Last Album
            </span>
            {lastAlbum && (
              <span className="mono" style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                {lastAlbum.recent_play_count} recent {lastAlbum.recent_play_count === 1 ? "play" : "plays"} ·{" "}
                {formatRelativeTime(lastAlbum.last_played_at)}
              </span>
            )}
          </div>

          {lastAlbum ? (
            <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
              {lastAlbum.image_url ? (
                <img
                  src={lastAlbum.image_url}
                  alt={lastAlbum.album_name}
                  style={{
                    width: 96,
                    height: 96,
                    borderRadius: 12,
                    objectFit: "cover",
                    flexShrink: 0,
                    boxShadow: "0 8px 24px rgba(0,0,0,0.45)",
                  }}
                />
              ) : (
                <div
                  style={{
                    width: 96,
                    height: 96,
                    borderRadius: 12,
                    background: "var(--bg-elevated)",
                    display: "grid",
                    placeItems: "center",
                    fontSize: 28,
                    fontWeight: 700,
                    color: "var(--text-secondary)",
                    flexShrink: 0,
                  }}
                >
                  {lastAlbum.album_name.slice(0, 1).toUpperCase()}
                </div>
              )}

              <div style={{ minWidth: 0, flex: 1, display: "flex", flexDirection: "column", gap: 5 }}>
                <div
                  className="clamp-2"
                  style={{
                    fontFamily: "var(--font-display)",
                    fontSize: 19,
                    fontWeight: 700,
                    lineHeight: 1.2,
                  }}
                >
                  {lastAlbum.album_name}
                </div>
                <div className="clamp-1" style={{ fontSize: 13.5, color: "var(--text-secondary)" }}>
                  {lastAlbum.artist_name}
                </div>
                {lastAlbum.recent_tracks.length > 0 && (
                  <div
                    className="clamp-1"
                    style={{ fontSize: 11.5, color: "var(--text-muted)" }}
                    title={lastAlbum.recent_tracks.join(" · ")}
                  >
                    Recent tracks: {lastAlbum.recent_tracks.slice(0, 3).join(" · ")}
                  </div>
                )}
                <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 4, flexWrap: "wrap" }}>
                  <a
                    href={lastAlbum.spotify_url}
                    target="_blank"
                    rel="noreferrer"
                    className="btn"
                    style={{ padding: "4px 10px", fontSize: 11.5, textDecoration: "none" }}
                  >
                    <ExternalLink size={12} /> Open in Spotify
                  </a>
                  {lastAlbum.in_static_dataset && lastAlbum.album_key && (
                    <button
                      className="btn"
                      style={{ padding: "4px 10px", fontSize: 11.5 }}
                      onClick={() => onInspect({ type: "album", key: lastAlbum.album_key })}
                    >
                      Inspect Album
                    </button>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div style={{ color: "var(--text-muted)", fontSize: 13, padding: "18px 0" }}>
              No recent albums recorded yet.
            </div>
          )}
        </div>
      </div>

      {/* Compact Your Current Vibe + CTA to Recommendations */}
      {vibe && (
        <div
          className="card"
          style={{
            padding: "14px 18px",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: 14,
            background:
              "linear-gradient(90deg, rgba(168,85,247,0.08), rgba(18,24,33,0.88) 45%, rgba(30,215,96,0.08))",
            borderColor: "rgba(168,85,247,0.22)",
          }}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 8, flex: 1, minWidth: 260 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Sparkles size={15} color="#a855f7" />
              <span style={{ fontFamily: "var(--font-display)", fontSize: 14, fontWeight: 600 }}>
                Your Current Vibe
              </span>
              <span style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>— {vibe.summary}</span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap" }}>
              {vibe.top_genres.map((g, idx) => (
                <span
                  key={g.genre}
                  className="pill"
                  style={{
                    borderColor: `${colorForGenre(g.genre, idx)}55`,
                    color: colorForGenre(g.genre, idx),
                    background: `${colorForGenre(g.genre, idx)}16`,
                  }}
                >
                  {g.genre} · <span className="mono">{g.share}%</span>
                </span>
              ))}
              {vibe.subgenres.slice(0, 4).map((sub) => (
                <span key={sub} className="pill" style={{ fontSize: 10.5, color: "var(--text-muted)" }}>
                  #{sub}
                </span>
              ))}
            </div>
          </div>

          <button className="btn btn-primary" onClick={onGoToRecommendations}>
            <Compass size={15} />
            Explore Recommendations
            <ArrowRight size={14} />
          </button>
        </div>
      )}

      {/* Recent Albums Shelf */}
      <div className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">
              <Disc3 size={15} color="#38bdf8" /> Recent Albums
            </h3>
            <p className="card-sub">Albums you've been spinning most recently</p>
          </div>
          <span className="pill mono">{recentAlbums.length} albums</span>
        </div>

        {recentAlbums.length > 0 ? (
          <div className="media-shelf-grid">
            {recentAlbums.map((alb) => (
              <div
                key={alb.album_key}
                className="media-tile"
                style={{ cursor: alb.in_static_dataset ? "pointer" : "default" }}
                onClick={() => {
                  if (alb.in_static_dataset && alb.album_key) {
                    onInspect({ type: "album", key: alb.album_key });
                  }
                }}
              >
                {alb.image_url ? (
                  <img src={alb.image_url} alt={alb.album_name} className="media-tile-art" />
                ) : (
                  <div className="media-tile-art-placeholder">
                    {alb.album_name.slice(0, 1).toUpperCase()}
                  </div>
                )}
                <div style={{ minWidth: 0 }}>
                  <div className="clamp-1" style={{ fontWeight: 600, fontSize: 13 }} title={alb.album_name}>
                    {alb.album_name}
                  </div>
                  <div className="clamp-1" style={{ fontSize: 11.5, color: "var(--text-secondary)", marginTop: 2 }}>
                    {alb.artist_name}
                  </div>
                </div>
                <div
                  style={{
                    marginTop: "auto",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 6,
                    fontSize: 11,
                    color: "var(--text-muted)",
                  }}
                >
                  <span className="mono">{formatRelativeTime(alb.last_played_at)}</span>
                  <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                    {effectiveSource === "live" &&
                      (alb.in_static_dataset && alb.album_key ? (
                        <Tooltip content="Matches your imported history — click tile to inspect full album stats">
                          <span
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              color: "var(--accent-emerald)",
                              opacity: 0.85,
                            }}
                          >
                            <History size={11} />
                          </span>
                        </Tooltip>
                      ) : (
                        <Tooltip content="Not in your imported static export (new since export or different title), so archive inspection isn't available.">
                          <span
                            style={{
                              fontSize: 9.5,
                              padding: "1px 5px",
                              borderRadius: 99,
                              background: "rgba(255,255,255,0.05)",
                              border: "1px solid var(--border-subtle)",
                              color: "var(--text-muted)",
                              lineHeight: 1.3,
                            }}
                          >
                            Live only
                          </span>
                        </Tooltip>
                      ))}
                    <a
                      href={alb.spotify_url}
                      target="_blank"
                      rel="noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      title="Open in Spotify"
                      style={{ color: "var(--text-muted)", display: "inline-flex" }}
                    >
                      <ExternalLink size={12} />
                    </a>
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="loading-state" style={{ minHeight: 100 }}>
            No recent albums available yet.
          </div>
        )}
      </div>

      {/* Recent Artists Shelf */}
      <div className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">
              <User size={15} color="#1ed760" /> Recent Artists
            </h3>
            <p className="card-sub">Artists in your latest sessions</p>
          </div>
          <span className="pill mono">{recentArtists.length} artists</span>
        </div>

        {recentArtists.length > 0 ? (
          <div className="artist-shelf-grid">
            {recentArtists.map((art) => (
              <div
                key={art.artist_key}
                className="media-tile"
                style={{
                  alignItems: "center",
                  textAlign: "center",
                  cursor: art.in_static_dataset ? "pointer" : "default",
                }}
                onClick={() => {
                  if (art.in_static_dataset && art.artist_key) {
                    onInspect({ type: "artist", key: art.artist_key });
                  }
                }}
              >
                {art.image_url ? (
                  <img
                    src={art.image_url}
                    alt={art.artist_name}
                    className="media-tile-art"
                    style={{ borderRadius: "50%", width: "84%" }}
                  />
                ) : (
                  <div
                    className="media-tile-art-placeholder"
                    style={{ borderRadius: "50%", width: "84%" }}
                  >
                    {art.artist_name.slice(0, 1).toUpperCase()}
                  </div>
                )}
                <div style={{ width: "100%", minWidth: 0 }}>
                  <div className="clamp-1" style={{ fontWeight: 600, fontSize: 13 }} title={art.artist_name}>
                    {art.artist_name}
                  </div>
                  <div className="clamp-1" style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 2 }}>
                    {art.primary_genre !== "Unclassified" ? art.primary_genre : art.last_track_name}
                  </div>
                </div>
                <div
                  style={{
                    width: "100%",
                    marginTop: "auto",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 6,
                    fontSize: 10.5,
                    color: "var(--text-muted)",
                  }}
                >
                  <span className="mono">{formatRelativeTime(art.last_played_at)}</span>
                  <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                    {effectiveSource === "live" &&
                      (art.in_static_dataset && art.artist_key ? (
                        <Tooltip content="Matches your imported history — click tile to inspect full artist stats">
                          <span
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              color: "var(--accent-emerald)",
                              opacity: 0.85,
                            }}
                          >
                            <History size={11} />
                          </span>
                        </Tooltip>
                      ) : (
                        <Tooltip content="Not in your imported static export (new since export), so archive inspection isn't available.">
                          <span
                            style={{
                              fontSize: 9.5,
                              padding: "1px 5px",
                              borderRadius: 99,
                              background: "rgba(255,255,255,0.05)",
                              border: "1px solid var(--border-subtle)",
                              color: "var(--text-muted)",
                              lineHeight: 1.3,
                            }}
                          >
                            Live only
                          </span>
                        </Tooltip>
                      ))}
                    <a
                      href={art.spotify_url}
                      target="_blank"
                      rel="noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      title="Open in Spotify"
                      style={{ color: "var(--text-muted)", display: "inline-flex" }}
                    >
                      <ExternalLink size={12} />
                    </a>
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="loading-state" style={{ minHeight: 100 }}>
            No recent artists available yet.
          </div>
        )}
      </div>

      {/* Recent Plays Timeline */}
      <div className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">
              <History size={15} color="#1ed760" /> Recent Plays
              {effectiveSource === "live" && (
                <InfoTip content="Rows matching your imported static export show a history icon and can be clicked to inspect full archive stats. 'Live only' rows are newer than your export or have a different title/version." />
              )}
            </h3>
            <p className="card-sub">
              {effectiveSource === "live"
                ? "Timestamped plays synced from Spotify and archived locally in SQLite"
                : "Most recent qualifying tracks from your active streaming history export"}
            </p>
          </div>
          <span className="pill mono">
            <Clock size={11} /> {recentPlays.length} plays
          </span>
        </div>

        {recentPlays.length > 0 ? (
          <div style={{ maxHeight: 390, overflowY: "auto" }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Track</th>
                  <th>Album</th>
                  <th>Genre</th>
                  <th style={{ textAlign: "right" }}>Length</th>
                  <th style={{ textAlign: "right" }}>Played</th>
                  <th style={{ width: 32 }} />
                </tr>
              </thead>
              <tbody>
                {recentPlays.map((p, i) => (
                  <tr
                    key={`${p.played_at}-${p.track_name}-${i}`}
                    className={p.in_static_dataset && p.track_key ? "clickable" : undefined}
                    onClick={() => {
                      if (p.in_static_dataset && p.track_key) {
                        onInspect({ type: "track", key: p.track_key });
                      }
                    }}
                  >
                    <td>
                      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                        {p.image_url ? (
                          <img src={p.image_url} alt={p.track_name} className="thumb" />
                        ) : (
                          <div className="thumb-placeholder">
                            {p.track_name.slice(0, 1).toUpperCase()}
                          </div>
                        )}
                        <div style={{ minWidth: 0 }}>
                          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                            <span style={{ fontWeight: 500, color: "var(--text-primary)" }}>
                              {p.track_name}
                            </span>
                            {effectiveSource === "live" &&
                              (p.in_static_dataset && p.track_key ? (
                                <Tooltip content="In your imported history — click row to inspect full timeline & stats">
                                  <span
                                    style={{
                                      display: "inline-flex",
                                      alignItems: "center",
                                      color: "var(--accent-emerald)",
                                      opacity: 0.8,
                                    }}
                                  >
                                    <History size={11} />
                                  </span>
                                </Tooltip>
                              ) : (
                                <Tooltip content="Not in your imported static export (new since export or different track version), so archive stats aren't available. Use the link on the right to open in Spotify.">
                                  <span
                                    style={{
                                      fontSize: 9.5,
                                      padding: "1px 6px",
                                      borderRadius: 99,
                                      background: "rgba(255,255,255,0.05)",
                                      border: "1px solid var(--border-subtle)",
                                      color: "var(--text-muted)",
                                      lineHeight: 1.35,
                                      cursor: "help",
                                    }}
                                  >
                                    Live only
                                  </span>
                                </Tooltip>
                              ))}
                          </div>
                          <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                            {p.artist_name}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td style={{ color: "var(--text-secondary)", fontSize: 12.5 }}>
                      {p.album_name || "—"}
                    </td>
                    <td>
                      {p.primary_genre && p.primary_genre !== "Unclassified" ? (
                        <span
                          className="pill"
                          style={{
                            borderColor: `${colorForGenre(p.primary_genre)}55`,
                            color: colorForGenre(p.primary_genre),
                          }}
                        >
                          {p.primary_genre}
                        </span>
                      ) : (
                        <span style={{ color: "var(--text-muted)", fontSize: 12 }}>—</span>
                      )}
                    </td>
                    <td className="mono" style={{ textAlign: "right", color: "var(--text-muted)", fontSize: 12 }}>
                      {formatDuration(p.duration_ms)}
                    </td>
                    <td
                      className="mono"
                      style={{ textAlign: "right", color: "var(--text-secondary)", fontSize: 11.5 }}
                      title={new Date(p.played_at).toLocaleString()}
                    >
                      {formatRelativeTime(p.played_at)}
                    </td>
                    <td style={{ textAlign: "right" }}>
                      <a
                        href={p.spotify_url}
                        target="_blank"
                        rel="noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        title="Open in Spotify"
                        style={{ color: "var(--text-muted)" }}
                      >
                        <ExternalLink size={13} />
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="loading-state" style={{ minHeight: 110 }}>
            No recent plays found yet.
          </div>
        )}
      </div>
      </div>
    </div>
  );
};
