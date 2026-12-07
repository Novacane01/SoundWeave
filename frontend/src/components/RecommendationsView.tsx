import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Bookmark,
  BookmarkCheck,
  Compass,
  Disc3,
  ExternalLink,
  History,
  Music2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Shuffle,
  Sparkles,
  User,
  Volume2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { api, invalidateListeningCache, isDemoMode, LISTENING_CACHE_TTL_MS } from "../api";
import { ArtworkImg } from "./ArtworkImg";
import { RefetchBar } from "./RefetchBar";
import { colorForGenre, ensureReadableOnDark } from "../colors";
import { ConfirmDialog } from "./ConfirmDialog";
import type {
  Dataset,
  ListeningSourceMode,
  RecommendationEntityFilter,
  RecommendationItem,
  RecommendationShelf,
  RecommendationsResponse,
  SpotifyConnectionStatus,
} from "../types";
import type { SelectedEntity } from "./EntityDrawer";
import { InfoTip, Tooltip } from "./Tooltip";

interface RecommendationsViewProps {
  activeDataset?: Dataset;
  spotifyStatus: SpotifyConnectionStatus | null;
  listeningSource: ListeningSourceMode;
  onChangeListeningSource: (mode: ListeningSourceMode) => void;
  isActive: boolean;
  cacheEpoch: number;
  onInspect: (entity: SelectedEntity) => void;
  onGoToConnect: () => void;
}

const ENTITY_FILTERS: { id: RecommendationEntityFilter; label: string }[] = [
  { id: "all", label: "All Mix" },
  { id: "track", label: "Tracks" },
  { id: "artist", label: "Artists" },
  { id: "album", label: "Albums" },
];

function formatFreshness(iso?: string): string | null {
  if (!iso) return null;
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return null;
  const diffSec = Math.max(0, Math.floor((Date.now() - parsed) / 1000));
  if (diffSec < 60) return "Updated just now";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `Updated ${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  return `Updated ${hrs}h ago`;
}

export const RecommendationsView: React.FC<RecommendationsViewProps> = ({
  activeDataset,
  spotifyStatus,
  listeningSource,
  onChangeListeningSource,
  isActive,
  cacheEpoch,
  onInspect,
  onGoToConnect,
}) => {
  const [data, setData] = useState<RecommendationsResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const [entityFilter, setEntityFilter] = useState<RecommendationEntityFilter>("all");
  const [allowDeepCuts, setAllowDeepCuts] = useState<boolean>(false);
  const [wildcardGenre, setWildcardGenre] = useState<string>("");
  const [throwbackGenre, setThrowbackGenre] = useState<string>("");
  const [seedOffset, setSeedOffset] = useState<number>(0);
  const [busyShelf, setBusyShelf] = useState<"all" | "wildcard" | "throwback">("all");
  const [busyLabel, setBusyLabel] = useState<string>("");

  const [showSavedCrate, setShowSavedCrate] = useState<boolean>(false);
  const [confirmRestoreOpen, setConfirmRestoreOpen] = useState<boolean>(false);
  const [savedItems, setSavedItems] = useState<RecommendationItem[]>([]);
  const [loadingSaved, setLoadingSaved] = useState<boolean>(false);

  // Shared 30s audio preview player
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const resolvedPreviewRef = useRef<Map<string, string | null>>(new Map());
  const [playingItem, setPlayingItem] = useState<RecommendationItem | null>(null);
  const [loadingPreviewKey, setLoadingPreviewKey] = useState<string | null>(null);
  const [audioProgress, setAudioProgress] = useState<number>(0);

  const isConnected = Boolean(spotifyStatus?.connected);
  const hasDataset = Boolean(activeDataset);
  const selectedSource: "live" | "export" =
    !hasDataset ? "live" : listeningSource === "export" ? "export" : isConnected ? "live" : "export";
  const isBusy = loading || refreshing;

  const stopAudio = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
    setPlayingItem(null);
    setAudioProgress(0);
  }, []);

  // Pause preview when leaving tab or unmounting
  useEffect(() => {
    if (!isActive) {
      stopAudio();
    }
  }, [isActive, stopAudio]);

  useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
    };
  }, []);

  const togglePreview = useCallback(
    async (item: RecommendationItem) => {
      if (playingItem?.item_key === item.item_key) {
        stopAudio();
        return;
      }

      let previewUrl = item.preview_url || resolvedPreviewRef.current.get(item.item_key) || null;
      if (!previewUrl && isDemoMode) {
        setLoadingPreviewKey(item.item_key);
        try {
          const res = await api.getGraphAudioPreview({
            entityType: item.entity_type === "album" ? "track" : item.entity_type,
            key: item.item_key,
            title: item.title,
            subtitle: item.subtitle,
          });
          previewUrl = res.preview_url;
          resolvedPreviewRef.current.set(item.item_key, previewUrl);
        } catch {
          previewUrl = null;
        } finally {
          setLoadingPreviewKey((cur) => (cur === item.item_key ? null : cur));
        }
      }

      if (!previewUrl) {
        toast.info("No 30s audio preview available for this pick.");
        return;
      }

      if (!audioRef.current) {
        audioRef.current = new Audio();
      }
      const audio = audioRef.current;
      audio.pause();
      audio.src = previewUrl;
      audio.volume = 0.85;
      audio.ontimeupdate = () => {
        if (audio.duration && Number.isFinite(audio.duration)) {
          setAudioProgress(Math.min(100, (audio.currentTime / audio.duration) * 100));
        }
      };
      audio.onended = () => {
        setPlayingItem(null);
        setAudioProgress(0);
      };
      audio.onerror = () => {
        setPlayingItem(null);
        setAudioProgress(0);
      };
      setPlayingItem(item);
      setAudioProgress(0);
      audio.play().catch(() => {
        setPlayingItem(null);
      });
    },
    [playingItem, stopAudio]
  );

  const lastFetchedRef = useRef<{ key: string; fetchedAtMs: number } | null>(null);
  const hasDataRef = useRef<boolean>(false);

  const currentKey = JSON.stringify({
    datasetId: activeDataset?.id ?? null,
    listeningSource: selectedSource,
    isConnected,
    allowDeepCuts,
    wildcardGenre,
    throwbackGenre,
    seedOffset,
    cacheEpoch,
  });

  const loadRecommendations = useCallback(
    async (opts?: { forceRefresh?: boolean; nextOffset?: number; nextWc?: string; nextTb?: string }) => {
      const force = opts?.forceRefresh ?? false;
      const off = opts?.nextOffset ?? seedOffset;
      const wc = opts?.nextWc !== undefined ? opts.nextWc : wildcardGenre;
      const tb = opts?.nextTb !== undefined ? opts.nextTb : throwbackGenre;

      if (force || hasDataRef.current) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError(null);
      try {
        const res = await api.getRecommendations({
          datasetId: activeDataset?.id,
          source: hasDataset ? listeningSource : "live",
          allowKnownDeepCuts: allowDeepCuts,
          wildcardGenre: wc || undefined,
          throwbackGenre: tb || undefined,
          seedOffset: off,
          refresh: force,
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
        const resolvedKey = JSON.stringify({
          datasetId: activeDataset?.id ?? null,
          listeningSource: selectedSource,
          isConnected,
          allowDeepCuts,
          wildcardGenre: wc,
          throwbackGenre: tb,
          seedOffset: off,
          cacheEpoch,
        });
        lastFetchedRef.current = { key: resolvedKey, fetchedAtMs };
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : "Could not generate recommendations.";
        setError(msg);
        if (hasDataRef.current) {
          toast.error("Could not refresh recommendations", { description: msg });
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
        setBusyShelf("all");
        setBusyLabel("");
      }
    },
    [activeDataset?.id, hasDataset, listeningSource, selectedSource, isConnected, allowDeepCuts, wildcardGenre, throwbackGenre, seedOffset, cacheEpoch]
  );

  const loadSavedCrate = useCallback(async () => {
    setLoadingSaved(true);
    try {
      const res = await api.getSavedRecommendations();
      setSavedItems(res.items);
    } catch {
      // ignore
    } finally {
      setLoadingSaved(false);
    }
  }, []);

  useEffect(() => {
    if (!isActive) return;
    const last = lastFetchedRef.current;
    if (last && last.key === currentKey && Date.now() - last.fetchedAtMs < LISTENING_CACHE_TTL_MS) {
      return;
    }
    loadRecommendations({ forceRefresh: false });
  }, [isActive, currentKey, loadRecommendations]);

  useEffect(() => {
    if (showSavedCrate) {
      loadSavedCrate();
    }
  }, [showSavedCrate, loadSavedCrate]);

  const handleToggleSave = async (item: RecommendationItem) => {
    const nextSaved = !item.is_saved;
    // Optimistic update across shelves & crate
    setData((prev) => {
      if (!prev) return prev;
      const patch = (list: RecommendationItem[]) =>
        list.map((it) => (it.item_key === item.item_key ? { ...it, is_saved: nextSaved } : it));
      return {
        ...prev,
        saved_count: Math.max(0, prev.saved_count + (nextSaved ? 1 : -1)),
        shelves: {
          vibe: { ...prev.shelves.vibe, items: patch(prev.shelves.vibe.items) },
          wildcard: { ...prev.shelves.wildcard, items: patch(prev.shelves.wildcard.items) },
          throwback: { ...prev.shelves.throwback, items: patch(prev.shelves.throwback.items) },
        },
      };
    });
    if (!nextSaved) {
      setSavedItems((prev) => prev.filter((it) => it.item_key !== item.item_key));
    }

    try {
      if (nextSaved) {
        await api.saveRecommendationFeedback(item, "saved");
      } else {
        await api.deleteRecommendationFeedback(item.item_key);
        toast(`Removed “${item.title}” from Saved Crate`, {
          action: {
            label: "Undo",
            onClick: () => {
              void api.saveRecommendationFeedback(item, "saved").then(() => {
                invalidateListeningCache("/api/recommendations");
                lastFetchedRef.current = null;
                void loadRecommendations({ forceRefresh: false });
                if (showSavedCrate) void loadSavedCrate();
              });
            },
          },
        });
      }
      invalidateListeningCache("/api/recommendations");
      if (showSavedCrate) {
        loadSavedCrate();
      }
    } catch {
      // Reload on failure
      invalidateListeningCache("/api/recommendations");
      lastFetchedRef.current = null;
      loadRecommendations({ forceRefresh: false });
    }
  };

  const handleDismiss = async (item: RecommendationItem) => {
    if (playingItem?.item_key === item.item_key) {
      stopAudio();
    }
    setData((prev) => {
      if (!prev) return prev;
      const drop = (list: RecommendationItem[]) =>
        list.filter((it) => it.item_key !== item.item_key);
      return {
        ...prev,
        dismissed_count: prev.dismissed_count + 1,
        saved_count: item.is_saved ? Math.max(0, prev.saved_count - 1) : prev.saved_count,
        shelves: {
          vibe: { ...prev.shelves.vibe, items: drop(prev.shelves.vibe.items) },
          wildcard: { ...prev.shelves.wildcard, items: drop(prev.shelves.wildcard.items) },
          throwback: { ...prev.shelves.throwback, items: drop(prev.shelves.throwback.items) },
        },
      };
    });
    setSavedItems((prev) => prev.filter((it) => it.item_key !== item.item_key));
    try {
      await api.saveRecommendationFeedback(item, "dismissed");
      invalidateListeningCache("/api/recommendations");
      toast(`Hidden “${item.title}” from recommendations`, {
        action: {
          label: "Undo",
          onClick: () => {
            void api.deleteRecommendationFeedback(item.item_key).then(() => {
              invalidateListeningCache("/api/recommendations");
              lastFetchedRef.current = null;
              void loadRecommendations({ forceRefresh: false });
            });
          },
        },
      });
    } catch {
      toast.error("Unable to hide recommendation. Try again.");
    }
  };

  const handleClearDismissed = async () => {
    try {
      await api.clearDismissedRecommendations();
      setConfirmRestoreOpen(false);
      invalidateListeningCache("/api/recommendations");
      lastFetchedRef.current = null;
      toast.success("Restored all dismissed recommendations");
      loadRecommendations({ forceRefresh: false });
    } catch {
      toast.error("Unable to restore dismissed items. Try again.");
    }
  };

  const cycleGenre = (
    current: string | undefined,
    available: string[],
    setter: (g: string) => void
  ) => {
    if (!available.length) return;
    const idx = current ? available.indexOf(current) : -1;
    const next = available[(idx + 1) % available.length];
    setter(next);
  };

  const handleShuffleAll = () => {
    stopAudio();
    setBusyShelf("all");
    setBusyLabel("Shuffling fresh recommendations...");
    const nextOffset = (seedOffset + 1) % 20;
    setSeedOffset(nextOffset);
  };

  const handleSelectWildcardGenre = (g: string) => {
    setBusyShelf("wildcard");
    setBusyLabel(`Loading ${g} wildcard picks...`);
    setWildcardGenre(g);
  };

  const handleSelectThrowbackGenre = (g: string) => {
    setBusyShelf("throwback");
    setBusyLabel(`Loading ${g} throwback picks...`);
    setThrowbackGenre(g);
  };

  const effectiveSource = selectedSource;

  const filterShelfItems = (items: RecommendationItem[]): RecommendationItem[] => {
    if (entityFilter === "all") return items.slice(0, 8);
    return items.filter((it) => it.entity_type === entityFilter);
  };

  const renderNoveltyBadge = (item: RecommendationItem) => {
    if (item.novelty === "vault") {
      return (
        <span
          className="pill"
          style={{
            background: "rgba(21, 20, 18, 0.88)",
            borderColor: "rgba(229, 169, 59, 0.55)",
            color: "#fcd34d",
            fontSize: 10,
            padding: "2px 7px",
          }}
        >
          From your vault
        </span>
      );
    }
    if (item.novelty === "deep_cut") {
      return (
        <Tooltip content="An unheard track or album from an artist already in your listening history.">
          <span
            className="pill"
            style={{
              background: "rgba(21, 20, 18, 0.88)",
              borderColor: "rgba(93, 169, 233, 0.55)",
              color: "#93c5fd",
              fontSize: 10,
              padding: "2px 7px",
            }}
          >
            Deep cut
          </span>
        </Tooltip>
      );
    }
    return (
      <span
        className="pill"
        style={{
          background: "rgba(21, 20, 18, 0.88)",
          borderColor: "rgba(52, 199, 123, 0.55)",
          color: "#86efac",
          fontSize: 10,
          padding: "2px 7px",
        }}
      >
        New to you
      </span>
    );
  };

  const renderCard = (item: RecommendationItem, inCrate = false) => {
    const isPlaying = playingItem?.item_key === item.item_key;
    const EntityIcon =
      item.entity_type === "artist" ? User : item.entity_type === "album" ? Disc3 : Music2;

    return (
      <div key={item.item_key} className={`rec-card ${isPlaying ? "playing" : ""}`}>
        <div className="rec-art-wrap">
          <ArtworkImg
            src={item.image_url}
            alt={item.title}
            fallbackLabel={item.title}
            className="rec-art-img"
            placeholderClassName="rec-art-img"
            placeholderStyle={{
              width: "100%",
              height: "100%",
              display: "grid",
              placeItems: "center",
              background: "var(--bg-elevated)",
              fontFamily: "var(--font-display)",
              fontSize: 30,
              fontWeight: 700,
              color: "var(--text-secondary)",
            }}
          />

          {/* Subtle gradient scrim for top badges */}
          <div
            style={{
              position: "absolute",
              inset: 0,
              background:
                "linear-gradient(180deg, rgba(8,11,15,0.68) 0%, transparent 45%, rgba(8,11,15,0.72) 100%)",
              pointerEvents: "none",
            }}
          />

          <div
            style={{
              position: "absolute",
              top: 8,
              left: 8,
              right: 8,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 6,
            }}
          >
            <span
              className="pill"
              style={{
                background: "rgba(21, 20, 18, 0.88)",
                borderColor: "rgba(245, 241, 234, 0.18)",
                color: "var(--ink-primary)",
                fontSize: 10,
                padding: "2px 7px",
                textTransform: "capitalize",
              }}
            >
              <EntityIcon size={10} /> {item.entity_type}
            </span>
            {renderNoveltyBadge(item)}
          </div>

          {(item.preview_url || isDemoMode) && (
            <button
              type="button"
              className="rec-preview-btn"
              onClick={() => void togglePreview(item)}
              disabled={loadingPreviewKey === item.item_key}
              aria-label={
                isPlaying
                  ? `Pause audio preview for ${item.title}`
                  : `Play 30-second audio preview for ${item.title}`
              }
              title={
                isPlaying
                  ? "Pause 30s preview"
                  : item.preview_track_name && item.entity_type !== "track"
                  ? `Preview 30s: ${item.preview_track_name}`
                  : "Play 30s preview"
              }
            >
              {loadingPreviewKey === item.item_key ? (
                <RefreshCw size={15} className="spin" aria-hidden="true" />
              ) : isPlaying ? (
                <Pause size={16} fill="currentColor" aria-hidden="true" />
              ) : (
                <Play size={16} fill="currentColor" style={{ marginLeft: 2 }} aria-hidden="true" />
              )}
            </button>
          )}

          {isPlaying && (
            <div
              style={{
                position: "absolute",
                left: 0,
                right: 0,
                bottom: 0,
                height: 3,
                background: "rgba(255,255,255,0.18)",
              }}
            >
              <div
                style={{
                  width: `${audioProgress}%`,
                  height: "100%",
                  background: "var(--accent-emerald)",
                  transition: "width 0.15s linear",
                }}
              />
            </div>
          )}
        </div>

        <div style={{ padding: "12px 13px", display: "flex", flexDirection: "column", gap: 8, flex: 1 }}>
          <div style={{ minWidth: 0 }}>
            <div
              className="clamp-1"
              style={{ fontWeight: 600, fontSize: 14, color: "var(--text-primary)" }}
              title={item.title}
            >
              {item.title}
            </div>
            <div
              className="clamp-1"
              style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 2 }}
              title={item.subtitle}
            >
              {item.subtitle}
              {item.release_year ? ` · ${item.release_year}` : ""}
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            {item.genre && (
              <span
                className="pill"
                style={{
                  fontSize: 10.5,
                  padding: "2px 7px",
                  borderColor: `${ensureReadableOnDark(colorForGenre(item.genre), "#151412")}55`,
                  color: ensureReadableOnDark(colorForGenre(item.genre), "#151412"),
                }}
              >
                {item.genre}
              </span>
            )}
            {item.preview_track_name && item.entity_type !== "track" && item.preview_url && (
              <span
                className="clamp-1"
                style={{ fontSize: 10.5, color: "var(--text-muted)", maxWidth: 145 }}
                title={`Sample: ${item.preview_track_name}`}
              >
                <Volume2 size={10} style={{ verticalAlign: "middle", marginRight: 3 }} />
                {item.preview_track_name}
              </span>
            )}
          </div>

          <Tooltip content={item.reason} maxWidth={300}>
            <div className="rec-reason-box">
              <span className="clamp-2">{item.reason}</span>
            </div>
          </Tooltip>

          <div
            style={{
              marginTop: "auto",
              paddingTop: 6,
              borderTop: "1px solid rgba(255,255,255,0.05)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 6,
            }}
          >
            <a
              href={item.spotify_url}
              target="_blank"
              rel="noreferrer"
              className="btn"
              style={{ padding: "5px 9px", fontSize: 11.5, textDecoration: "none" }}
              title="Open in Spotify"
            >
              <ExternalLink size={12} /> Spotify
            </a>

            <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
              {item.in_static_dataset && item.entity_key && (
                <button
                  type="button"
                  className="btn btn-icon"
                  style={{ minWidth: 28, minHeight: 28 }}
                  onClick={() => onInspect({ type: item.entity_type, key: item.entity_key! })}
                  aria-label={`Inspect ${item.title} in your listening history`}
                  title="Inspect in your listening history"
                >
                  <History size={13} aria-hidden="true" />
                </button>
              )}

              <button
                type="button"
                className="btn"
                style={{
                  padding: "4px 9px",
                  minHeight: 28,
                  fontSize: "0.74rem",
                  borderColor: item.is_saved ? "var(--accent-border)" : undefined,
                  color: item.is_saved ? "var(--accent)" : undefined,
                  background: item.is_saved ? "var(--accent-soft)" : undefined,
                }}
                onClick={() => handleToggleSave(item)}
                title={item.is_saved ? "Remove from Saved Crate" : "Save for later"}
              >
                {item.is_saved ? <BookmarkCheck size={13} aria-hidden="true" /> : <Bookmark size={13} aria-hidden="true" />}
                {inCrate ? "Remove" : item.is_saved ? "Saved" : "Save"}
              </button>

              {!inCrate && (
                <button
                  type="button"
                  className="btn btn-icon"
                  style={{ minWidth: 28, minHeight: 28, color: "var(--ink-muted)" }}
                  onClick={() => handleDismiss(item)}
                  aria-label={`Hide ${item.title} from recommendations`}
                  title="Not for me (hide & remember)"
                >
                  <X size={13} aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  };

  const renderShelf = (
    shelf: RecommendationShelf,
    accentColor: string,
    icon: React.ReactNode,
    genreSwitcher?: {
      activeGenre: string | undefined;
      availableGenres: string[];
      onSelectGenre: (g: string) => void;
    }
  ) => {
    const visibleItems = filterShelfItems(shelf.items);
    const shelfIsBusy = isBusy && (busyShelf === "all" || busyShelf === shelf.id);
    const displayedGenre = genreSwitcher?.activeGenre || shelf.active_genre;

    return (
      <div className="card refetch-surface" style={{ borderColor: `${accentColor}26`, overflow: "hidden" }}>
        <RefetchBar active={shelfIsBusy} label={`Updating ${shelf.title}`} />
        <div className="card-header">
          <div>
            <h3 className="card-title">
              {icon}
              <span>{shelf.title}</span>
              {displayedGenre && (
                <span
                  className="pill"
                  style={{
                    borderColor: `${colorForGenre(displayedGenre)}55`,
                    color: colorForGenre(displayedGenre),
                    background: `${colorForGenre(displayedGenre)}16`,
                  }}
                >
                  {displayedGenre}
                </span>
              )}
              {shelfIsBusy && (
                <span
                  className="pill"
                  style={{
                    color: "#7dd3fc",
                    borderColor: "rgba(95, 168, 211, 0.4)",
                    background: "rgba(95, 168, 211, 0.12)",
                  }}
                >
                  <RefreshCw size={10} className="spin" /> Updating...
                </span>
              )}
            </h3>
            <p className="card-sub">{shelf.subtitle}</p>
          </div>

          {genreSwitcher && genreSwitcher.availableGenres.length > 0 && (
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <select
                className="select"
                aria-label={`Select genre for ${shelf.title}`}
                value={displayedGenre || ""}
                onChange={(e) => genreSwitcher.onSelectGenre(e.target.value)}
                style={{ fontSize: 12, padding: "5px 8px" }}
              >
                {genreSwitcher.availableGenres.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              </select>
              <button
                className="btn"
                style={{ fontSize: 12, padding: "5px 10px" }}
                onClick={() =>
                  cycleGenre(
                    displayedGenre,
                    genreSwitcher.availableGenres,
                    genreSwitcher.onSelectGenre
                  )
                }
              >
                {shelfIsBusy ? <RefreshCw size={12} className="spin" /> : <Shuffle size={12} />}
                {shelfIsBusy ? "Loading..." : "Try another genre"}
              </button>
            </div>
          )}
        </div>

        <div className={shelfIsBusy ? "content-updating" : undefined} aria-busy={shelfIsBusy}>
          {visibleItems.length > 0 ? (
            <div className="rec-shelf-grid">
              {visibleItems.map((it) => renderCard(it))}
            </div>
          ) : (
            <div className="loading-state" style={{ minHeight: 110, flexDirection: "column", gap: 8 }}>
              <span style={{ color: "var(--text-muted)" }}>
                No matching {entityFilter === "all" ? "recommendations" : `${entityFilter}s`} left on this shelf.
              </span>
              <button className="btn" onClick={handleShuffleAll}>
                <RefreshCw size={13} /> Shuffle fresh picks
              </button>
            </div>
          )}
        </div>
      </div>
    );
  };

  if (loading && !data) {
    return (
      <div className="loading-state" style={{ flexDirection: "column", gap: 12, minHeight: 320 }}>
        <Compass size={26} color="var(--accent)" />
        <div style={{ fontWeight: 600 }}>Building your personalized recommendations...</div>
        <div style={{ fontSize: 12.5, color: "var(--text-muted)" }}>
          Finding new artists, tracks, albums, and 30-second previews matched to your listening profile
        </div>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="card" style={{ borderColor: "rgba(251,113,133,0.35)" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
          <span style={{ color: "#fda4af", fontSize: 13 }}>{error}</span>
          <button className="btn btn-primary" onClick={() => loadRecommendations({ forceRefresh: true })}>
            <RefreshCw size={13} /> Retry
          </button>
        </div>
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      {/* Header & Discovery Controls */}
      <div
        className="card refetch-surface"
        style={{
          padding: "16px 18px",
          display: "flex",
          flexDirection: "column",
          gap: 14,
          background: "var(--bg-surface)",
          borderColor: "var(--border-subtle)",
          overflow: "hidden",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: 12,
          }}
        >
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <h2
                className="editorial-title"
                style={{
                  margin: 0,
                  fontSize: "1.55rem",
                  fontWeight: 600,
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                }}
              >
                <Compass size={20} color="var(--accent)" aria-hidden="true" /> Recommendations
              </h2>
              {!refreshing && formatFreshness(data?.fetched_at) && (
                <span className="pill" style={{ color: "var(--ink-muted)", fontSize: "0.72rem" }}>
                  {formatFreshness(data?.fetched_at)}
                </span>
              )}
              {refreshing && (
                <span className="pill" style={{ color: "var(--accent-cyan)", borderColor: "var(--status-info-border)" }}>
                  Refreshing picks…
                </span>
              )}
            </div>
            <p className="card-sub" style={{ marginTop: 4 }}>
              Discover new tracks, artists, and albums tailored to your current listening, genre wildcards, and past throwbacks.
            </p>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <button
              className={`btn ${showSavedCrate ? "btn-primary" : ""}`}
              onClick={() => setShowSavedCrate((s) => !s)}
            >
              <BookmarkCheck size={14} />
              Saved Crate ({data?.saved_count ?? 0})
            </button>

            <button className="btn" onClick={handleShuffleAll} disabled={refreshing}>
              <Shuffle size={13} /> Shuffle Picks
            </button>

            <button
              className="btn"
              onClick={() => loadRecommendations({ forceRefresh: true })}
              disabled={isBusy}
              title="Fetch fresh discovery results now (auto-refreshes every 5 min)"
            >
              <RefreshCw size={13} className={isBusy ? "spin" : undefined} />
              {isBusy ? "Loading..." : "Refresh"}
            </button>
          </div>
        </div>

        {/* Control Bar: Source + Entity Type + Deep Cuts + Restore Dismissed */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: 10,
            paddingTop: 10,
            borderTop: "1px solid var(--border-subtle)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <div className="seg-control">
              {ENTITY_FILTERS.map((f) => (
                <button
                  key={f.id}
                  className={`seg-btn ${entityFilter === f.id ? "active" : ""}`}
                  onClick={() => setEntityFilter(f.id)}
                >
                  {f.label}
                </button>
              ))}
            </div>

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
              >
                Live Recent {!isConnected && "· Connect"}
              </button>
              <Tooltip
                content={
                  hasDataset
                    ? undefined
                    : "Import a Spotify export in Datasets & Spotify to use Static Export"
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
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
              <label
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 7,
                  fontSize: 12,
                  color: "var(--text-secondary)",
                  cursor: "pointer",
                  userSelect: "none",
                }}
              >
                <input
                  type="checkbox"
                  checked={allowDeepCuts}
                  onChange={(e) => setAllowDeepCuts(e.target.checked)}
                  style={{ accentColor: "var(--accent-emerald)" }}
                />
                Allow deep cuts by known artists
              </label>
              <InfoTip
                content="When off, only brand-new artists not in your history are recommended. Turn this on to also mix in unheard tracks and albums from artists you already listen to."
                maxWidth={290}
              />
            </span>

            {(data?.dismissed_count ?? 0) > 0 && (
              <>
                <button
                  type="button"
                  className="btn"
                  style={{ padding: "4px 9px", fontSize: "0.74rem", color: "var(--ink-secondary)" }}
                  onClick={() => setConfirmRestoreOpen(true)}
                  title="Reset all dismissed items so they can be recommended again"
                >
                  <RotateCcw size={11} aria-hidden="true" /> Restore {data?.dismissed_count} dismissed
                </button>
                <ConfirmDialog
                  open={confirmRestoreOpen}
                  onOpenChange={setConfirmRestoreOpen}
                  title="Restore all dismissed recommendations?"
                  description={`This clears all ${data?.dismissed_count ?? 0} dismissed items so they can appear in your discovery shelves again.`}
                  confirmLabel="Restore All Dismissed"
                  destructive={false}
                  onConfirm={handleClearDismissed}
                />
              </>
            )}
          </div>
        </div>

        <RefetchBar
          active={isBusy}
          label={
            busyLabel ||
            (selectedSource === "live"
              ? "Fetching Live Recent recommendations"
              : "Building Static Export recommendations")
          }
        />
      </div>

      {/* Expandable Saved Crate */}
      {showSavedCrate && (
        <div
          className="card"
          style={{
            borderColor: "rgba(52, 199, 123, 0.35)",
            background: "rgba(14, 24, 22, 0.72)",
          }}
        >
          <div className="card-header">
            <div>
              <h3 className="card-title">
                <BookmarkCheck size={16} color="var(--accent)" /> Your Saved Crate
              </h3>
              <p className="card-sub">
                Tracks, artists, and albums you bookmarked to check out later
              </p>
            </div>
            <button className="btn" onClick={() => setShowSavedCrate(false)}>
              <X size={13} /> Close
            </button>
          </div>
          {loadingSaved ? (
            <div className="loading-state" style={{ minHeight: 90 }}>
              Loading saved crate...
            </div>
          ) : savedItems.length > 0 ? (
            <div className="rec-shelf-grid">
              {savedItems.map((it) => renderCard(it, true))}
            </div>
          ) : (
            <div className="loading-state" style={{ minHeight: 90, color: "var(--text-muted)" }}>
              Nothing saved yet. Click Save on any recommendation card below to bookmark it here.
            </div>
          )}
        </div>
      )}

      {/* The 3 Curated Discovery Shelves */}
      {data && (
        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          {renderShelf(
            data.shelves.vibe,
            "#34c77b",
            <Sparkles size={16} color="var(--accent)" />
          )}

          {renderShelf(
            data.shelves.wildcard,
            "#5fa8d3",
            <Compass size={16} color="var(--accent-cyan)" />,
            {
              activeGenre: wildcardGenre || data.shelves.wildcard.active_genre,
              availableGenres: data.available_wildcard_genres,
              onSelectGenre: handleSelectWildcardGenre,
            }
          )}

          {renderShelf(
            data.shelves.throwback,
            "#f59e0b",
            <History size={16} color="#f59e0b" />,
            {
              activeGenre: throwbackGenre || data.shelves.throwback.active_genre,
              availableGenres: data.available_throwback_genres,
              onSelectGenre: handleSelectThrowbackGenre,
            }
          )}
        </div>
      )}

      {/* Viewport-pinned floating loading indicator (always visible even when scrolled down) */}
      {isBusy && (
        <div
          className="floating-busy-toast"
          style={playingItem ? { bottom: 86 } : undefined}
        >
          <RefreshCw size={14} className="spin" color="var(--accent-cyan)" />
          <span>
            {busyLabel ||
              (selectedSource === "live"
                ? "Fetching Live Recent recommendations..."
                : "Building Static Export recommendations...")}
          </span>
        </div>
      )}

      {/* Floating 30s Audio Preview Dock */}
      {playingItem && (
        <div className="preview-dock">
          {playingItem.image_url ? (
            <img
              src={playingItem.image_url}
              alt={playingItem.title}
              style={{ width: 42, height: 42, borderRadius: 8, objectFit: "cover", flexShrink: 0 }}
            />
          ) : (
            <div className="thumb-placeholder" style={{ width: 42, height: 42 }}>
              <Volume2 size={16} />
            </div>
          )}
          <div style={{ minWidth: 0, flex: 1 }}>
            <div className="clamp-1" style={{ fontSize: 13, fontWeight: 600 }}>
              {playingItem.preview_track_name || playingItem.title}
            </div>
            <div className="clamp-1" style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
              {playingItem.entity_type === "artist" ? playingItem.title : playingItem.subtitle} · 30s Preview
            </div>
            <div
              style={{
                marginTop: 5,
                height: 4,
                borderRadius: 99,
                background: "rgba(255,255,255,0.12)",
                overflow: "hidden",
              }}
            >
              <div
                style={{
                  width: `${audioProgress}%`,
                  height: "100%",
                  background: "var(--accent-emerald)",
                  transition: "width 0.15s linear",
                }}
              />
            </div>
          </div>
          <a
            href={playingItem.spotify_url}
            target="_blank"
            rel="noreferrer"
            className="btn"
            style={{ fontSize: 12, textDecoration: "none" }}
          >
            <ExternalLink size={12} /> Full Track
          </a>
          <button
            type="button"
            className="btn btn-primary"
            aria-label="Stop audio preview"
            onClick={stopAudio}
            style={{ padding: "7px 10px" }}
          >
            <Pause size={14} /> Stop
          </button>
        </div>
      )}
    </div>
  );
};
