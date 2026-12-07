import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import type { GraphAudioPreview, TimeMachinePeriod } from "../types";

const MUTED_PREF_KEY = "soundweave_time_machine_muted";
const CLIENT_PREVIEW_TTL_MS = 12 * 60 * 1000;
const SETTLE_DEBOUNCE_MS = 250;
const TARGET_VOLUME = 0.45;
const FADE_IN_MS = 220;
const FADE_OUT_MS = 180;

export type TimeMachineAudioStatus =
  | "idle"
  | "loading"
  | "playing"
  | "paused"
  | "unavailable"
  | "blocked"
  | "ended";

export interface TimeMachineAudioState {
  status: TimeMachineAudioStatus;
  trackKey: string | null;
  progress: number; // 0..100
  currentSec: number;
  durationSec: number;
  spotifyUrl: string | null;
}

const INITIAL_AUDIO_STATE: TimeMachineAudioState = {
  status: "idle",
  trackKey: null,
  progress: 0,
  currentSec: 0,
  durationSec: 30,
  spotifyUrl: null,
};

export function useTimeMachineAudio(opts: {
  periods: TimeMachinePeriod[];
  activeIdx: number;
  datasetId: number | undefined;
  isActive: boolean;
}) {
  const { periods, activeIdx, datasetId, isActive } = opts;

  const [muted, setMuted] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(MUTED_PREF_KEY) === "true";
    } catch {
      return false;
    }
  });
  const [userPaused, setUserPaused] = useState<boolean>(true);
  const [audioState, setAudioState] = useState<TimeMachineAudioState>(INITIAL_AUDIO_STATE);
  const [deezerCovers, setDeezerCovers] = useState<Record<string, string>>({});
  const [resolvedPreviewKeys, setResolvedPreviewKeys] = useState<Record<string, true>>({});

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const fadeRafRef = useRef<number | null>(null);
  const debounceTimerRef = useRef<number | null>(null);
  const seqRef = useRef<number>(0);
  const activePlayingKeyRef = useRef<string | null>(null);
  const loadingKeyRef = useRef<string | null>(null);
  const previewCacheRef = useRef<Map<string, { fetchedAt: number; data: GraphAudioPreview }>>(
    new Map()
  );
  const inFlightRef = useRef<Map<string, Promise<GraphAudioPreview | null>>>(new Map());

  const currentPeriod = periods[activeIdx] ?? null;
  const currentTrack = currentPeriod?.top_track ?? null;

  const cancelFade = useCallback(() => {
    if (fadeRafRef.current !== null) {
      cancelAnimationFrame(fadeRafRef.current);
      fadeRafRef.current = null;
    }
  }, []);

  const cancelDebounce = useCallback(() => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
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

  const stopImmediately = useCallback(() => {
    seqRef.current += 1;
    activePlayingKeyRef.current = null;
    loadingKeyRef.current = null;
    cancelDebounce();
    cancelFade();
    setAudioState(INITIAL_AUDIO_STATE);
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
      audio.currentTime = 0;
    }
  }, [cancelDebounce, cancelFade]);

  const fetchPreview = useCallback(
    async (
      track: { track_key: string; track_name: string; artist_name: string },
      refresh = false
    ): Promise<GraphAudioPreview | null> => {
      const cacheKey = `${datasetId ?? 0}::${track.track_key}`;
      const now = Date.now();
      if (!refresh) {
        const cached = previewCacheRef.current.get(cacheKey);
        if (cached && now - cached.fetchedAt < CLIENT_PREVIEW_TTL_MS) {
          return cached.data;
        }
        const existing = inFlightRef.current.get(cacheKey);
        if (existing) return existing;
      }

      const promise = api
        .getGraphAudioPreview({
          entityType: "track",
          key: track.track_key,
          title: track.track_name,
          subtitle: track.artist_name,
          datasetId,
          refresh,
        })
        .then((data) => {
          previewCacheRef.current.set(cacheKey, { fetchedAt: Date.now(), data });
          if (data.album_image_url) {
            setDeezerCovers((prev) =>
              prev[track.track_key] === data.album_image_url
                ? prev
                : { ...prev, [track.track_key]: data.album_image_url! }
            );
          }
          setResolvedPreviewKeys((prev) =>
            prev[track.track_key] ? prev : { ...prev, [track.track_key]: true }
          );
          return data;
        })
        .catch(() => {
          setResolvedPreviewKeys((prev) =>
            prev[track.track_key] ? prev : { ...prev, [track.track_key]: true }
          );
          return null;
        })
        .finally(() => {
          inFlightRef.current.delete(cacheKey);
        });

      if (!refresh) {
        inFlightRef.current.set(cacheKey, promise);
      }
      return promise;
    },
    [datasetId]
  );

  // Lazy prefetch active card + ±2 neighbors (for snappy previews & Deezer album cover fallback)
  useEffect(() => {
    if (!isActive || periods.length === 0) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      const indices = [activeIdx, activeIdx + 1, activeIdx - 1, activeIdx + 2, activeIdx - 2];
      const seen = new Set<string>();
      for (const idx of indices) {
        if (cancelled) return;
        const p = periods[idx];
        if (!p) continue;
        const t = p.top_track;
        if (seen.has(t.track_key)) continue;
        seen.add(t.track_key);
        void fetchPreview(t);
      }
    }, 120);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isActive, periods, activeIdx, fetchPreview]);

  // Ensure shared HTMLAudioElement exists and attach timeupdate/ended listeners
  useEffect(() => {
    if (!audioRef.current) {
      audioRef.current = new Audio();
      audioRef.current.preload = "auto";
    }
    const audio = audioRef.current;

    const onTimeUpdate = () => {
      const dur = audio.duration && Number.isFinite(audio.duration) ? audio.duration : 30;
      const cur = audio.currentTime || 0;
      setAudioState((prev) => ({
        ...prev,
        currentSec: cur,
        durationSec: dur,
        progress: dur > 0 ? Math.min(100, (cur / dur) * 100) : 0,
      }));
    };

    const onEnded = () => {
      setAudioState((prev) => ({ ...prev, status: "ended", progress: 100 }));
    };

    audio.addEventListener("timeupdate", onTimeUpdate);
    audio.addEventListener("ended", onEnded);
    return () => {
      audio.removeEventListener("timeupdate", onTimeUpdate);
      audio.removeEventListener("ended", onEnded);
    };
  }, []);

  // Stop when tab hidden or unmounted, and require explicit click / Journey to start next time
  useEffect(() => {
    if (!isActive) {
      setUserPaused(true);
      stopImmediately();
    }
  }, [isActive, stopImmediately]);

  useEffect(() => {
    return () => {
      stopImmediately();
    };
  }, [stopImmediately]);

  const startPlaybackForTrack = useCallback(
    async (
      track: { track_key: string; track_name: string; artist_name: string },
      seq: number,
      allowRetry = true
    ) => {
      const audio = audioRef.current;
      if (!audio) return;

      loadingKeyRef.current = track.track_key;
      setAudioState({
        status: "loading",
        trackKey: track.track_key,
        progress: 0,
        currentSec: 0,
        durationSec: 30,
        spotifyUrl: null,
      });

      const data = await fetchPreview(track, !allowRetry);
      if (seq !== seqRef.current) return;

      if (!data || !data.preview_url) {
        activePlayingKeyRef.current = null;
        loadingKeyRef.current = null;
        audio.pause();
        setAudioState({
          status: "unavailable",
          trackKey: track.track_key,
          progress: 0,
          currentSec: 0,
          durationSec: 30,
          spotifyUrl: data?.spotify_url ?? null,
        });
        return;
      }

      // If audio is still playing (e.g. direct unlock), fade out briefly before swapping src
      if (!audio.paused) {
        await new Promise<void>((resolve) => {
          fadeVolume(audio, audio.volume, 0, Math.min(120, FADE_OUT_MS), () => {
            audio.pause();
            resolve();
          });
        });
        if (seq !== seqRef.current) return;
      }

      audio.onerror = () => {
        if (seq !== seqRef.current) return;
        if (allowRetry) {
          void startPlaybackForTrack(track, seq, false);
        } else {
          loadingKeyRef.current = null;
          setAudioState((prev) => ({ ...prev, status: "unavailable" }));
        }
      };

      audio.src = data.preview_url;
      audio.currentTime = 0;
      audio.volume = 0;

      try {
        await audio.play();
        if (seq !== seqRef.current) {
          audio.pause();
          return;
        }
        activePlayingKeyRef.current = track.track_key;
        loadingKeyRef.current = null;
        setAudioState({
          status: "playing",
          trackKey: track.track_key,
          progress: 0,
          currentSec: 0,
          durationSec: audio.duration && Number.isFinite(audio.duration) ? audio.duration : 30,
          spotifyUrl: data.spotify_url ?? null,
        });
        fadeVolume(audio, 0, TARGET_VOLUME, FADE_IN_MS);
      } catch (err: unknown) {
        if (seq !== seqRef.current) return;
        loadingKeyRef.current = null;
        const name = err instanceof DOMException ? err.name : "";
        if (name === "NotAllowedError") {
          activePlayingKeyRef.current = null;
          setAudioState({
            status: "blocked",
            trackKey: track.track_key,
            progress: 0,
            currentSec: 0,
            durationSec: 30,
            spotifyUrl: data.spotify_url ?? null,
          });
        } else {
          setAudioState((prev) => ({ ...prev, status: "unavailable" }));
        }
      }
    },
    [fetchPreview, fadeVolume]
  );

  // Trigger debounced preview playback when centered Period Card changes
  useEffect(() => {
    if (!isActive || !currentTrack) return;

    if (muted || userPaused) {
      cancelDebounce();
      const audio = audioRef.current;
      if (audio && !audio.paused) {
        fadeVolume(audio, audio.volume, 0, FADE_OUT_MS, () => {
          audio.pause();
        });
      }
      activePlayingKeyRef.current = null;
      setAudioState((prev) => ({
        ...prev,
        trackKey: currentTrack.track_key,
        status:
          prev.status === "unavailable" && prev.trackKey === currentTrack.track_key
            ? "unavailable"
            : "paused",
      }));
      return;
    }

    // If already loading this exact track (e.g. from unlockAndPlay), don't cancel or restart it
    if (loadingKeyRef.current === currentTrack.track_key) {
      return;
    }

    // Consecutive #1 streak continuity: if same track_key is already playing, keep playing seamlessly!
    if (
      activePlayingKeyRef.current === currentTrack.track_key &&
      audioRef.current &&
      !audioRef.current.paused &&
      !audioRef.current.ended
    ) {
      return;
    }

    cancelDebounce();
    // Smoothly fade out the outgoing track during the settle debounce
    const outgoingAudio = audioRef.current;
    if (outgoingAudio && !outgoingAudio.paused) {
      fadeVolume(outgoingAudio, outgoingAudio.volume, 0, FADE_OUT_MS, () => {
        outgoingAudio.pause();
      });
    }
    const nextSeq = ++seqRef.current;
    debounceTimerRef.current = window.setTimeout(() => {
      void startPlaybackForTrack(currentTrack, nextSeq, true);
    }, SETTLE_DEBOUNCE_MS);

    return () => {
      cancelDebounce();
    };
  }, [isActive, currentTrack, muted, userPaused, cancelDebounce, fadeVolume, startPlaybackForTrack]);

  const toggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(MUTED_PREF_KEY, String(next));
      } catch {
        // ignore storage errors
      }
      if (!next) {
        setUserPaused(false);
      }
      return next;
    });
  }, []);

  const prepareForJourney = useCallback(() => {
    setMuted(false);
    setUserPaused(false);
    try {
      window.localStorage.setItem(MUTED_PREF_KEY, "false");
    } catch {
      // ignore storage errors
    }
  }, []);

  const unlockAndPlay = useCallback(() => {
    if (!currentTrack) return;
    setMuted(false);
    setUserPaused(false);
    try {
      window.localStorage.setItem(MUTED_PREF_KEY, "false");
    } catch {
      // ignore storage errors
    }
    cancelDebounce();
    const nextSeq = ++seqRef.current;
    void startPlaybackForTrack(currentTrack, nextSeq, true);
  }, [currentTrack, cancelDebounce, startPlaybackForTrack]);

  const togglePlayPause = useCallback(() => {
    const audio = audioRef.current;
    if (!currentTrack) return;
    if (muted || audioState.status === "blocked") {
      unlockAndPlay();
      return;
    }
    if (!audio || !audio.src || activePlayingKeyRef.current !== currentTrack.track_key) {
      unlockAndPlay();
      return;
    }
    cancelFade();
    if (!audio.paused) {
      setUserPaused(true);
      fadeVolume(audio, audio.volume, 0, FADE_OUT_MS, () => {
        audio.pause();
      });
      setAudioState((prev) => ({ ...prev, status: "paused" }));
    } else {
      setUserPaused(false);
      if (audio.ended || (audio.duration && audio.currentTime >= audio.duration - 0.15)) {
        audio.currentTime = 0;
      }
      audio.volume = 0;
      audio
        .play()
        .then(() => {
          activePlayingKeyRef.current = currentTrack.track_key;
          setAudioState((prev) => ({ ...prev, status: "playing" }));
          fadeVolume(audio, 0, TARGET_VOLUME, FADE_IN_MS);
        })
        .catch(() => {
          setAudioState((prev) => ({ ...prev, status: "blocked" }));
        });
    }
  }, [audioState.status, cancelFade, currentTrack, fadeVolume, muted, unlockAndPlay]);

  const seekToFraction = useCallback((frac: number) => {
    const audio = audioRef.current;
    if (!audio || !audio.duration || !Number.isFinite(audio.duration)) return;
    const clamped = Math.max(0, Math.min(1, frac));
    audio.currentTime = clamped * audio.duration;
    setAudioState((prev) => ({
      ...prev,
      progress: clamped * 100,
      currentSec: audio.currentTime,
    }));
  }, []);

  return {
    muted,
    audioState,
    deezerCovers,
    resolvedPreviewKeys,
    toggleMute,
    togglePlayPause,
    unlockAndPlay,
    prepareForJourney,
    seekToFraction,
  };
}
