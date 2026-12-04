import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import type { GraphAudioPreview, GraphNode } from "../types";

const HOVER_AUDIO_PREF_KEY = "soundweave_graph_hover_audio";
const CLIENT_PREVIEW_TTL_MS = 12 * 60 * 1000; // 12 minutes
const HOVER_DWELL_MS = 300;
const TARGET_VOLUME = 0.45;
const FADE_IN_MS = 220;
const FADE_OUT_MS = 180;

export interface HoverPreviewState {
  status: "idle" | "loading" | "playing" | "paused" | "ended" | "blocked";
  nodeId: string | null;
  nodeLabel: string | null;
  trackTitle: string | null;
  artistName: string | null;
  albumName: string | null;
  albumImageUrl: string | null;
  fullDurationSec: number | null;
  explicit: boolean;
  spotifyUrl: string | null;
  deezerUrl: string | null;
  previewProgress: number; // 0..100
  previewCurrentSec: number;
  previewDurationSec: number;
}

const IDLE_STATE: HoverPreviewState = {
  status: "idle",
  nodeId: null,
  nodeLabel: null,
  trackTitle: null,
  artistName: null,
  albumName: null,
  albumImageUrl: null,
  fullDurationSec: null,
  explicit: false,
  spotifyUrl: null,
  deezerUrl: null,
  previewProgress: 0,
  previewCurrentSec: 0,
  previewDurationSec: 30,
};

export function useHoverAudioPreview(opts: {
  hoveredNode: GraphNode | null;
  focusedNode: GraphNode | null;
  nodeType: "artist" | "track" | "genre";
  datasetId?: number;
  isActive: boolean;
  keepAlive?: boolean;
}) {
  const { hoveredNode, focusedNode, nodeType, datasetId, isActive, keepAlive = false } = opts;

  const [enabled, setEnabled] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem(HOVER_AUDIO_PREF_KEY);
      return saved === null ? true : saved === "true";
    } catch {
      return true;
    }
  });

  const [previewState, setPreviewState] = useState<HoverPreviewState>(IDLE_STATE);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const fadeRafRef = useRef<number | null>(null);
  const dwellTimerRef = useRef<number | null>(null);
  const seqRef = useRef<number>(0);
  // Tracks which entity key currently owns the audio player (for seamless Full -> Focus handoff!)
  const activeKeyRef = useRef<string | null>(null);
  const clientCacheRef = useRef<Map<string, { fetchedAt: number; data: GraphAudioPreview }>>(
    new Map()
  );

  const cancelFade = useCallback(() => {
    if (fadeRafRef.current !== null) {
      cancelAnimationFrame(fadeRafRef.current);
      fadeRafRef.current = null;
    }
  }, []);

  const cancelDwell = useCallback(() => {
    if (dwellTimerRef.current !== null) {
      window.clearTimeout(dwellTimerRef.current);
      dwellTimerRef.current = null;
    }
  }, []);

  const fadeVolume = useCallback(
    (audio: HTMLAudioElement, from: number, to: number, durationMs: number, onDone?: () => void) => {
      cancelFade();
      const start = performance.now();
      audio.volume = Math.max(0, Math.min(1, from));

      const step = (now: number) => {
        const t = Math.min(1, (now - start) / durationMs);
        audio.volume = Math.max(0, Math.min(1, from + (to - from) * t));
        if (t < 1) {
          fadeRafRef.current = requestAnimationFrame(step);
        } else {
          fadeRafRef.current = null;
          onDone?.();
        }
      };
      fadeRafRef.current = requestAnimationFrame(step);
    },
    [cancelFade]
  );

  const fadeOutAndStop = useCallback(() => {
    seqRef.current += 1;
    activeKeyRef.current = null;
    cancelDwell();
    setPreviewState(IDLE_STATE);
    const audio = audioRef.current;
    if (!audio || audio.paused) {
      cancelFade();
      return;
    }
    const startVol = audio.volume;
    fadeVolume(audio, startVol, 0, FADE_OUT_MS, () => {
      audio.pause();
      audio.currentTime = 0;
    });
  }, [cancelDwell, cancelFade, fadeVolume]);

  const stopImmediately = useCallback(() => {
    seqRef.current += 1;
    activeKeyRef.current = null;
    cancelDwell();
    cancelFade();
    setPreviewState(IDLE_STATE);
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
      audio.currentTime = 0;
    }
  }, [cancelDwell, cancelFade]);

  const toggleEnabled = useCallback(() => {
    setEnabled((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(HOVER_AUDIO_PREF_KEY, String(next));
      } catch {
        // ignore
      }
      if (!next) {
        stopImmediately();
      }
      return next;
    });
  }, [stopImmediately]);

  const togglePlayPause = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !audio.src) return;
    cancelFade();
    if (!audio.paused) {
      audio.pause();
      setPreviewState((prev) => (prev.status === "playing" ? { ...prev, status: "paused" } : prev));
    } else {
      if (audio.ended || (audio.duration && audio.currentTime >= audio.duration - 0.15)) {
        audio.currentTime = 0;
      }
      audio.volume = TARGET_VOLUME;
      audio
        .play()
        .then(() => {
          setPreviewState((prev) =>
            prev.nodeId ? { ...prev, status: "playing" } : prev
          );
        })
        .catch(() => {
          // ignore
        });
    }
  }, [cancelFade]);

  const seekToFraction = useCallback((frac: number) => {
    const audio = audioRef.current;
    if (!audio || !audio.duration || !Number.isFinite(audio.duration)) return;
    const clamped = Math.max(0, Math.min(1, frac));
    audio.currentTime = clamped * audio.duration;
    setPreviewState((prev) => ({
      ...prev,
      previewProgress: clamped * 100,
      previewCurrentSec: audio.currentTime,
    }));
  }, []);

  // Stop immediately when tab becomes hidden or on unmount
  useEffect(() => {
    if (!isActive) {
      stopImmediately();
    }
  }, [isActive, stopImmediately]);

  useEffect(() => {
    return () => {
      cancelDwell();
      cancelFade();
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
    };
  }, [cancelDwell, cancelFade]);

  // Clear "autoplay blocked" banner automatically on next user click anywhere
  useEffect(() => {
    if (previewState.status !== "blocked") return;
    const onUnlock = () => {
      activeKeyRef.current = null;
      setPreviewState(IDLE_STATE);
    };
    window.addEventListener("pointerdown", onUnlock, { once: true });
    return () => window.removeEventListener("pointerdown", onUnlock);
  }, [previewState.status]);

  // Target selection:
  // - In Focus View: always plays the focused node (hovering neighbors does NOT switch audio; click to traverse).
  // - In Full Graph: hovering any node previews it after 300ms dwell.
  // - Clicking a hovered node in Full Graph hands off seamlessly to Focus View with zero restart!
  const desiredNode = focusedNode ?? hoveredNode;
  const isHoverDriven = !focusedNode && Boolean(hoveredNode);
  const desiredKey = desiredNode ? `${nodeType}::${desiredNode.id}` : null;

  useEffect(() => {
    if (!enabled || !isActive) {
      fadeOutAndStop();
      return;
    }

    if (!desiredNode || !desiredKey) {
      if (keepAlive && activeKeyRef.current) {
        // User moved pointer onto the Now Playing pill/card — keep it alive!
        cancelDwell();
        return;
      }
      fadeOutAndStop();
      return;
    }

    // Seamless handoff: already playing/loaded/paused for this exact node!
    if (activeKeyRef.current === desiredKey) {
      cancelDwell();
      return;
    }

    const token = ++seqRef.current;
    cancelDwell();

    const targetNode = desiredNode;
    const targetKey = desiredKey;
    const cacheKey = `${nodeType}::${targetNode.id}::${targetNode.sublabel}`;
    const dwellMs = isHoverDriven ? HOVER_DWELL_MS : 0;

    const launch = async () => {
      if (seqRef.current !== token) return;
      activeKeyRef.current = targetKey;

      const fetchPreview = async (forceRefresh = false): Promise<GraphAudioPreview | null> => {
        if (!forceRefresh) {
          const hit = clientCacheRef.current.get(cacheKey);
          if (hit && Date.now() - hit.fetchedAt < CLIENT_PREVIEW_TTL_MS) {
            return hit.data;
          }
        }
        try {
          const res = await api.getGraphAudioPreview({
            entityType: nodeType,
            key: targetNode.id,
            title: targetNode.label,
            subtitle: nodeType === "track" ? targetNode.sublabel : targetNode.primary_genre,
            datasetId,
            refresh: forceRefresh,
          });
          clientCacheRef.current.set(cacheKey, { fetchedAt: Date.now(), data: res });
          return res;
        } catch {
          return null;
        }
      };

      const hasCached = clientCacheRef.current.has(cacheKey);
      if (!hasCached) {
        setPreviewState({
          ...IDLE_STATE,
          status: "loading",
          nodeId: targetNode.id,
          nodeLabel: targetNode.label,
        });
      }

      const startPlayback = async (preview: GraphAudioPreview, allowRetry: boolean) => {
        if (seqRef.current !== token) return;
        if (!preview.preview_url) {
          setPreviewState(IDLE_STATE);
          return;
        }

        if (!audioRef.current) {
          audioRef.current = new Audio();
        }
        const audio = audioRef.current;
        cancelFade();
        audio.pause();
        audio.src = preview.preview_url;
        audio.volume = 0;

        audio.ontimeupdate = () => {
          if (seqRef.current !== token) return;
          const dur = audio.duration && Number.isFinite(audio.duration) ? audio.duration : 30;
          const pct = Math.min(100, (audio.currentTime / Math.max(0.1, dur)) * 100);
          setPreviewState((prev) =>
            prev.nodeId === targetNode.id
              ? {
                  ...prev,
                  previewProgress: pct,
                  previewCurrentSec: audio.currentTime,
                  previewDurationSec: dur,
                }
              : prev
          );
        };

        audio.onended = () => {
          if (seqRef.current === token) {
            setPreviewState((prev) =>
              prev.nodeId === targetNode.id
                ? { ...prev, status: "ended", previewProgress: 100 }
                : prev
            );
          }
        };

        audio.onerror = async () => {
          if (seqRef.current !== token) return;
          if (allowRetry) {
            const refreshed = await fetchPreview(true);
            if (refreshed && refreshed.preview_url && seqRef.current === token) {
              startPlayback(refreshed, false);
              return;
            }
          }
          setPreviewState(IDLE_STATE);
        };

        const baseMeta: Omit<HoverPreviewState, "status"> = {
          nodeId: targetNode.id,
          nodeLabel: targetNode.label,
          trackTitle: preview.track_title || targetNode.label,
          artistName: preview.artist_name || targetNode.sublabel || "",
          albumName: preview.album_name || null,
          albumImageUrl: preview.album_image_url || targetNode.image_url || null,
          fullDurationSec: preview.duration_sec ?? null,
          explicit: Boolean(preview.explicit),
          spotifyUrl: preview.spotify_url || null,
          deezerUrl: preview.deezer_url || null,
          previewProgress: 0,
          previewCurrentSec: 0,
          previewDurationSec: 30,
        };

        try {
          await audio.play();
          if (seqRef.current !== token) {
            audio.pause();
            return;
          }
          setPreviewState({ ...baseMeta, status: "playing" });
          fadeVolume(audio, 0, TARGET_VOLUME, FADE_IN_MS);
        } catch (err: unknown) {
          if (seqRef.current !== token) return;
          const isAutoplayBlock =
            err instanceof DOMException && err.name === "NotAllowedError";
          if (isAutoplayBlock) {
            setPreviewState({ ...baseMeta, status: "blocked" });
          } else {
            setPreviewState(IDLE_STATE);
          }
        }
      };

      const data = await fetchPreview(false);
      if (seqRef.current !== token) return;
      if (data && data.preview_url) {
        startPlayback(data, true);
      } else {
        setPreviewState(IDLE_STATE);
      }
    };

    if (dwellMs === 0) {
      launch();
    } else {
      dwellTimerRef.current = window.setTimeout(launch, dwellMs);
    }

    return () => {
      cancelDwell();
    };
  }, [
    desiredNode,
    desiredKey,
    isHoverDriven,
    keepAlive,
    nodeType,
    datasetId,
    enabled,
    isActive,
    cancelDwell,
    cancelFade,
    fadeOutAndStop,
    fadeVolume,
  ]);

  return {
    enabled,
    toggleEnabled,
    previewState,
    togglePlayPause,
    seekToFraction,
    stopImmediately,
  };
}
