import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  Compass,
  Disc3,
  ExternalLink,
  Music2,
  Radio,
  RefreshCw,
  User,
} from "lucide-react";
import { toast } from "sonner";
import { api, LISTENING_CACHE_TTL_MS } from "../api";
import { colorForGenre, ensureReadableOnDark } from "../colors";
import type {
  Dataset,
  HomeRecentResponse,
  ListeningSourceMode,
  SpotifyConnectionStatus,
} from "../types";
import type { SelectedEntity } from "./EntityDrawer";
import { Tooltip } from "./Tooltip";

interface HomeViewProps {
  activeDataset?: Dataset;
  spotifyStatus: SpotifyConnectionStatus | null;
  listeningSource: ListeningSourceMode;
  onChangeListeningSource: (mode: ListeningSourceMode) => void;
  isActive: boolean;
  cacheEpoch: number;
  onInspect: (entity: SelectedEntity) => void;
  onGoToRecommendations: () => void;
  onGoToConnect: () => void;
}

const dateFormatter = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const dateYearFormatter = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" });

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
    const d = new Date(iso);
    return days > 300 ? dateYearFormatter.format(d) : dateFormatter.format(d);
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

function formatSharePct(rawShare: number): number {
  if (!Number.isFinite(rawShare) || rawShare <= 0) return 0;
  return rawShare <= 1 ? Math.round(rawShare * 100) : Math.round(rawShare);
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
  const hasDataRef = useRef<boolean>(false);

  const isConnected = Boolean(spotifyStatus?.connected);
  const hasDataset = Boolean(activeDataset);
  const selectedSource: "live" | "export" =
    !hasDataset ? "live" : listeningSource === "export" ? "export" : isConnected ? "live" : "export";
  const isBusy = loading || refreshing;

  const currentKey = JSON.stringify({
    datasetId: activeDataset?.id ?? null,
    listeningSource: selectedSource,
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
          datasetId: activeDataset?.id,
          source: hasDataset ? listeningSource : "live",
          refresh: forceRefresh,
        });
        setData(res);
        hasDataRef.current = true;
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
        const msg = err instanceof Error ? err.message : "Could not load recent listening.";
        setError(msg);
        if (hasDataRef.current) {
          toast.error("Unable to refresh recent listening", {
            description: msg,
            duration: Infinity,
            action: {
              label: "Retry",
              onClick: () => {
                void loadHome(true);
              },
            },
          });
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [activeDataset?.id, hasDataset, listeningSource, currentKey]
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
        <Radio size={22} color="var(--accent)" aria-hidden="true" />
        <span>Loading your recent listening…</span>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="error-banner" role="alert">
        <span>Unable to load recent listening. {error}</span>
        <button type="button" className="btn btn-primary" onClick={() => loadHome(true)}>
          <RefreshCw size={13} aria-hidden="true" /> Retry
        </button>
      </div>
    );
  }

  const lastPlayed = data?.last_played || null;
  const lastAlbum = data?.last_album || null;
  const recentAlbums = data?.recent_albums || [];
  const recentArtists = data?.recent_artists || [];
  const recentPlays = data?.recent_plays || [];
  const visibleAlbums = recentAlbums.slice(0, 6);
  const visibleArtists = recentArtists.slice(0, 12);
  const visiblePlays = recentPlays.slice(0, 12);
  const vibe = data?.current_vibe;
  const heroAccent = lastPlayed ? colorForGenre(lastPlayed.primary_genre) : "#c4723e";

  const vibeGenres = (vibe?.top_genres || []).slice(0, 5);
  const totalVibeShare = vibeGenres.reduce((acc, g) => acc + Math.max(0, formatSharePct(g.share)), 0) || 1;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      {/* Top Studio Header Strip */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 12,
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <h2
              className="editorial-title"
              style={{
                margin: 0,
                fontSize: "1.6rem",
                fontWeight: 600,
              }}
            >
              Jump Back In
            </h2>
            {effectiveSource === "live" ? (
              <span className="pill pill-emerald">
                <span className="live-dot" aria-hidden="true" />
                Live Spotify{data?.account?.display_name ? ` · ${data.account.display_name}` : ""}
              </span>
            ) : (
              <span className="pill">
                Static Export · {data?.dataset_name || activeDataset?.name || "Static Export"}
              </span>
            )}
          </div>
          <span style={{ fontSize: "var(--text-xs)", color: "var(--ink-muted)" }}>
            {data?.date_range_label || "Latest listening activity"}
            {data?.fetched_at ? ` · Updated ${formatRelativeTime(data.fetched_at)}` : ""}
          </span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <div className="seg-control" role="group" aria-label="Listening Scope">
            <button
              type="button"
              aria-pressed={effectiveSource === "live"}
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
            <Tooltip
              content={
                hasDataset
                  ? undefined
                  : "Import a Spotify export in Datasets & Spotify to view Static Export"
              }
            >
              <button
                type="button"
                aria-pressed={effectiveSource === "export"}
                aria-disabled={!hasDataset}
                className={`seg-btn ${effectiveSource === "export" ? "active" : ""}`}
                onClick={() => {
                  if (!hasDataset) return;
                  onChangeListeningSource("export");
                }}
              >
                Static Export
              </button>
            </Tooltip>
          </div>

          <button
            type="button"
            className="btn"
            onClick={() => loadHome(true)}
            disabled={isBusy}
            title="Sync fresh recent listening now"
          >
            <RefreshCw size={13} className={isBusy ? "spin" : undefined} aria-hidden="true" />
            {isBusy ? "Loading…" : "Refresh"}
          </button>
        </div>
      </div>

      {isBusy && (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }} role="status" aria-live="polite">
          <div className="loading-bar-track">
            <div className="loading-bar-fill" />
          </div>
          <div className="updating-banner">
            <RefreshCw size={13} className="spin" aria-hidden="true" />
            <span>
              {selectedSource === "live"
                ? "Syncing Live Spotify recent plays, albums, and artwork…"
                : `Loading recent listening from ${activeDataset?.name || "Static Export"}…`}
            </span>
          </div>
        </div>
      )}

      {data?.warnings && data.warnings.length > 0 && (
        <div className="notice-banner" style={{ marginBottom: 0 }}>
          <span>{data.warnings.join(" · ")}</span>
        </div>
      )}

      <div
        className={isBusy ? "content-updating" : undefined}
        style={{ display: "flex", flexDirection: "column", gap: 18 }}
      >
        {/* Unified Listening Booth Deck: Now Playing / Last Track + Current Vibe Spectrum */}
        <section className="booth-deck" aria-label="Featured track and current vibe">
          <div
            className="booth-deck-wash"
            aria-hidden="true"
            style={{
              background: `radial-gradient(circle at 12% 50%, ${heroAccent}, transparent 52%)`,
            }}
          />

          <div className="booth-deck-left">
            {lastPlayed ? (
              <>
                {lastPlayed.image_url ? (
                  <img
                    src={lastPlayed.image_url}
                    alt={lastPlayed.track_name}
                    style={{
                      width: 120,
                      height: 120,
                      borderRadius: 10,
                      objectFit: "cover",
                      flexShrink: 0,
                      outline: "1px solid oklch(1 0 0 / 0.1)",
                      outlineOffset: "-1px",
                      boxShadow: "0 10px 28px rgba(0, 0, 0, 0.45)",
                    }}
                  />
                ) : (
                  <div
                    className="thumb-placeholder"
                    style={{ width: 120, height: 120, borderRadius: 10, fontSize: "1.8rem" }}
                  >
                    <Music2 size={32} color="var(--ink-muted)" aria-hidden="true" />
                  </div>
                )}

                <div style={{ minWidth: 0, flex: 1 }}>
                  <h3
                    className="editorial-title clamp-2"
                    style={{ margin: 0, fontSize: "1.75rem", fontWeight: 600 }}
                    title={lastPlayed.track_name}
                  >
                    {lastPlayed.track_name}
                  </h3>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 10,
                      flexWrap: "wrap",
                      marginTop: 5,
                      fontSize: "var(--text-sm)",
                      color: "var(--ink-secondary)",
                    }}
                  >
                    <span className="clamp-1">
                      {lastPlayed.artist_name}
                      {lastPlayed.album_name ? ` · ${lastPlayed.album_name}` : ""}
                    </span>
                    <span
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 6,
                        fontSize: "var(--text-xs)",
                        color: lastPlayed.is_playing ? "var(--accent)" : "var(--ink-muted)",
                        fontWeight: 500,
                      }}
                    >
                      {lastPlayed.is_playing && <span className="live-dot" aria-hidden="true" />}
                      {lastPlayed.is_playing ? "Now Playing" : `Played ${formatRelativeTime(lastPlayed.played_at)}`}
                    </span>
                  </div>

                  <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 14, flexWrap: "wrap" }}>
                    {lastPlayed.in_static_dataset && lastPlayed.track_key ? (
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={() => onInspect({ type: "track", key: lastPlayed.track_key! })}
                      >
                        Inspect Track
                      </button>
                    ) : lastPlayed.in_static_dataset && lastPlayed.artist_key ? (
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={() => onInspect({ type: "artist", key: lastPlayed.artist_key! })}
                      >
                        Inspect Artist
                      </button>
                    ) : null}

                    {lastAlbum && (
                      <button
                        type="button"
                        className="btn"
                        onClick={() => {
                          if (lastAlbum.in_static_dataset && lastAlbum.album_key) {
                            onInspect({ type: "album", key: lastAlbum.album_key });
                          } else if (lastAlbum.artist_key) {
                            onInspect({ type: "artist", key: lastAlbum.artist_key });
                          }
                        }}
                        title={`Last Album: ${lastAlbum.album_name} by ${lastAlbum.artist_name}`}
                      >
                        <Disc3 size={13} aria-hidden="true" />
                        <span className="clamp-1" style={{ maxWidth: 190 }}>
                          Last Album: {lastAlbum.album_name}
                        </span>
                      </button>
                    )}

                    {lastPlayed.spotify_url && (
                      <a
                        href={lastPlayed.spotify_url}
                        target="_blank"
                        rel="noreferrer"
                        className="btn btn-ghost"
                      >
                        <ExternalLink size={13} aria-hidden="true" /> Spotify
                      </a>
                    )}
                  </div>
                </div>
              </>
            ) : (
              <div style={{ color: "var(--ink-muted)", fontSize: "var(--text-sm)" }}>
                No recent tracks found in this Listening Scope.
              </div>
            )}
          </div>

          <div className="booth-deck-right">
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
              <span style={{ fontSize: "var(--text-sm)", fontWeight: 600, color: "var(--ink-primary)" }}>
                Current Vibe
              </span>
              <button
                type="button"
                className="btn btn-ghost"
                style={{ minHeight: 28, padding: "2px 8px", fontSize: "var(--text-xs)", color: "var(--accent)" }}
                onClick={onGoToRecommendations}
              >
                <Compass size={13} aria-hidden="true" /> Explore Recommendations{" "}
                <ArrowRight size={13} aria-hidden="true" />
              </button>
            </div>

            {vibeGenres.length > 0 && (
              <>
                <div className="booth-spectrum" aria-label="Recent genre mix">
                  {vibeGenres.map((g) => {
                    const pct = formatSharePct(g.share);
                    const widthPct = Math.max(6, Math.round((pct / totalVibeShare) * 100));
                    return (
                      <span
                        key={g.genre}
                        style={{
                          width: `${widthPct}%`,
                          background: colorForGenre(g.genre),
                        }}
                        title={`${g.genre}: ${pct}%`}
                      />
                    );
                  })}
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: "6px 14px", fontSize: "var(--text-xs)" }}>
                  {vibeGenres.map((g) => {
                    const gColor = ensureReadableOnDark(colorForGenre(g.genre), "#171513");
                    return (
                      <button
                        key={g.genre}
                        type="button"
                        onClick={() => onInspect({ type: "genre", key: g.genre })}
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 6,
                          border: 0,
                          background: "transparent",
                          padding: 0,
                          color: "var(--ink-secondary)",
                          cursor: "pointer",
                          fontSize: "inherit",
                        }}
                      >
                        <span
                          aria-hidden="true"
                          style={{ width: 8, height: 8, borderRadius: 2, background: gColor, flexShrink: 0 }}
                        />
                        <span>{g.genre}</span>
                        <span className="mono" style={{ color: "var(--ink-muted)" }}>
                          {formatSharePct(g.share)}%
                        </span>
                      </button>
                    );
                  })}
                </div>
              </>
            )}

            {vibe?.summary && (
              <p style={{ margin: 0, fontSize: "var(--text-xs)", color: "var(--ink-muted)", lineHeight: 1.5 }}>
                {vibe.summary}
              </p>
            )}
          </div>
        </section>

        {/* Above-the-Fold Split: Recent Albums (Left) + Recent Plays (Right) */}
        <div className="booth-split">
          <section className="card" aria-label="Recent Albums">
            <div className="card-header">
              <div>
                <h3 className="card-title">
                  <Disc3 size={15} color="var(--accent)" aria-hidden="true" /> Recent Albums
                </h3>
                <p className="card-sub">Albums you have been spinning most recently</p>
              </div>
              <span className="mono" style={{ fontSize: "var(--text-xs)", color: "var(--ink-muted)" }}>
                {visibleAlbums.length} {visibleAlbums.length === 1 ? "album" : "albums"}
              </span>
            </div>

            {visibleAlbums.length > 0 ? (
              <div className="booth-album-grid">
                {visibleAlbums.map((alb) => (
                  <div key={alb.album_key} className="media-tile">
                    <button
                      type="button"
                      onClick={() => {
                        if (alb.in_static_dataset && alb.album_key) {
                          onInspect({ type: "album", key: alb.album_key });
                        } else if (alb.artist_key) {
                          onInspect({ type: "artist", key: alb.artist_key });
                        }
                      }}
                      style={{
                        border: 0,
                        background: "transparent",
                        padding: 0,
                        textAlign: "start",
                        cursor: "pointer",
                        display: "flex",
                        flexDirection: "column",
                        gap: 8,
                        width: "100%",
                        color: "inherit",
                      }}
                      title={`${alb.album_name} — ${alb.artist_name}`}
                    >
                      {alb.image_url ? (
                        <img src={alb.image_url} alt={alb.album_name} className="media-tile-art" />
                      ) : (
                        <div className="media-tile-art-placeholder" aria-hidden="true">
                          {alb.album_name.slice(0, 1).toUpperCase()}
                        </div>
                      )}
                      <div style={{ minWidth: 0, width: "100%" }}>
                        <div className="clamp-1" style={{ fontSize: "var(--text-sm)", fontWeight: 600 }}>
                          {alb.album_name}
                        </div>
                        <div className="clamp-1" style={{ fontSize: "var(--text-xs)", color: "var(--ink-muted)" }}>
                          {alb.artist_name}
                        </div>
                      </div>
                    </button>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        fontSize: "0.72rem",
                        color: "var(--ink-muted)",
                      }}
                    >
                      <span className="mono">{formatRelativeTime(alb.last_played_at)}</span>
                      {alb.spotify_url && (
                        <a
                          href={alb.spotify_url}
                          target="_blank"
                          rel="noreferrer"
                          className="btn btn-ghost btn-icon"
                          style={{ minWidth: 26, minHeight: 26 }}
                          aria-label={`Open ${alb.album_name} in Spotify`}
                        >
                          <ExternalLink size={12} aria-hidden="true" />
                        </a>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p style={{ margin: 0, fontSize: "var(--text-sm)", color: "var(--ink-muted)" }}>
                No recent albums found in this window.
              </p>
            )}
          </section>

          <section className="card booth-plays-card" aria-label="Recent Plays">
            <div className="card-header">
              <div>
                <h3 className="card-title">
                  <Music2 size={15} color="var(--accent-cyan)" aria-hidden="true" /> Recent Plays
                </h3>
                <p className="card-sub">Select any track to open its listening timeline</p>
              </div>
              <span className="mono" style={{ fontSize: "var(--text-xs)", color: "var(--ink-muted)" }}>
                {visiblePlays.length} {visiblePlays.length === 1 ? "play" : "plays"}
              </span>
            </div>

            {visiblePlays.length > 0 ? (
              <div className="booth-plays-body">
                <div className="table-scroll booth-plays-scroll">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Track</th>
                        <th style={{ textAlign: "end" }}>Length</th>
                        <th style={{ textAlign: "end" }}>Played</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visiblePlays.map((p, idx) => {
                      const canInspect = Boolean(p.in_static_dataset && (p.track_key || p.artist_key));
                      const handleRowInspect = () => {
                        if (p.track_key) onInspect({ type: "track", key: p.track_key });
                        else if (p.artist_key) onInspect({ type: "artist", key: p.artist_key });
                      };
                      return (
                        <tr
                          key={`${p.played_at}-${idx}`}
                          className={canInspect ? "clickable" : undefined}
                          onClick={canInspect ? handleRowInspect : undefined}
                        >
                          <td style={{ maxWidth: 240 }}>
                            {canInspect ? (
                              <button
                                type="button"
                                className="row-action-btn"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleRowInspect();
                                }}
                                title={`${p.track_name} — ${p.artist_name}`}
                              >
                                {p.image_url ? (
                                  <img src={p.image_url} alt="" aria-hidden="true" className="thumb" />
                                ) : (
                                  <div className="thumb-placeholder" aria-hidden="true">
                                    {p.track_name.slice(0, 1).toUpperCase()}
                                  </div>
                                )}
                                <div style={{ minWidth: 0 }}>
                                  <div className="clamp-1" style={{ fontWeight: 500 }}>
                                    {p.track_name}
                                  </div>
                                  <div className="clamp-1" style={{ fontSize: "0.74rem", color: "var(--ink-muted)" }}>
                                    {p.artist_name}
                                  </div>
                                </div>
                              </button>
                            ) : (
                              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                                {p.image_url ? (
                                  <img src={p.image_url} alt="" aria-hidden="true" className="thumb" />
                                ) : (
                                  <div className="thumb-placeholder" aria-hidden="true">
                                    {p.track_name.slice(0, 1).toUpperCase()}
                                  </div>
                                )}
                                <div style={{ minWidth: 0 }}>
                                  <div className="clamp-1" style={{ fontWeight: 500 }}>
                                    {p.track_name}
                                  </div>
                                  <div className="clamp-1" style={{ fontSize: "0.74rem", color: "var(--ink-muted)" }}>
                                    {p.artist_name}
                                  </div>
                                </div>
                              </div>
                            )}
                          </td>
                          <td className="mono" style={{ textAlign: "end", color: "var(--ink-muted)", fontSize: "0.76rem" }}>
                            {formatDuration(p.duration_ms)}
                          </td>
                          <td className="mono" style={{ textAlign: "end", color: "var(--ink-muted)", fontSize: "0.76rem" }}>
                            {p.is_playing ? (
                              <span style={{ color: "var(--accent)", fontWeight: 600 }}>Live</span>
                            ) : (
                              formatRelativeTime(p.played_at)
                            )}
                          </td>
                        </tr>
                      );
                    })}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              <p style={{ margin: 0, fontSize: "var(--text-sm)", color: "var(--ink-muted)" }}>
                No recent plays in this Listening Scope.
              </p>
            )}
          </section>
        </div>

        {/* Recent Artists Shelf */}
        {visibleArtists.length > 0 && (
          <section className="card" aria-label="Recent Artists">
            <div className="card-header">
              <div>
                <h3 className="card-title">
                  <User size={15} color="var(--accent-violet)" aria-hidden="true" /> Recent Artists
                </h3>
                <p className="card-sub">Artists in your latest listening sessions</p>
              </div>
              <span className="mono" style={{ fontSize: "var(--text-xs)", color: "var(--ink-muted)" }}>
                {visibleArtists.length} {visibleArtists.length === 1 ? "artist" : "artists"}
              </span>
            </div>

            <div className="artist-shelf-grid">
              {visibleArtists.map((art) => (
                <button
                  key={art.artist_key}
                  type="button"
                  className="media-tile"
                  style={{ alignItems: "center", textAlign: "center", cursor: "pointer" }}
                  onClick={() => onInspect({ type: "artist", key: art.artist_key })}
                  title={`${art.artist_name} — ${art.primary_genre}`}
                >
                  {art.image_url ? (
                    <img
                      src={art.image_url}
                      alt={art.artist_name}
                      className="media-tile-art"
                      style={{ borderRadius: "50%" }}
                    />
                  ) : (
                    <div
                      className="media-tile-art-placeholder"
                      style={{ borderRadius: "50%" }}
                      aria-hidden="true"
                    >
                      {art.artist_name.slice(0, 1).toUpperCase()}
                    </div>
                  )}
                  <div className="clamp-1" style={{ width: "100%", fontSize: "var(--text-sm)", fontWeight: 600 }}>
                    {art.artist_name}
                  </div>
                  <div className="clamp-1" style={{ width: "100%", fontSize: "var(--text-xs)", color: "var(--ink-muted)" }}>
                    {art.recent_play_count} {art.recent_play_count === 1 ? "play" : "plays"}
                  </div>
                </button>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
};
