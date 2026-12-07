import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Database,
  ExternalLink,
  Flame,
  Loader2,
  Pause,
  Play,
  Volume2,
  VolumeX,
} from "lucide-react";
import { api, isDemoMode } from "../api";
import { resolveDemoFallbackArt } from "./ArtworkImg";
import { RefetchBar } from "./RefetchBar";
import { Tooltip } from "./Tooltip";
import { colorForGenre, ensureReadableOnDark } from "../colors";
import type { SelectedEntity } from "./EntityDrawer";
import { useTimeMachineAudio } from "./useTimeMachineAudio";
import type {
  Dataset,
  TimeMachineEntity,
  TimeMachineGranularity,
  TimeMachineMetric,
  TimeMachinePeriod,
  TimeMachineResponse,
} from "../types";

interface TimeMachineViewProps {
  activeDataset: Dataset | undefined;
  isActive: boolean;
  cacheEpoch: number;
  onInspect: (entity: SelectedEntity) => void;
  onGoToDatasets: () => void;
}

type JourneySpeedSec = 8 | 10 | 15 | 30;
const JOURNEY_SPEEDS: JourneySpeedSec[] = [8, 10, 15, 30];
const UNAVAILABLE_LINGER_MS = 4000;

/** Extract a vibrant dominant hex color from a cover URL (falls back to null on CORS/error). */
const extractedColorCache = new Map<string, string | null>();

function extractAccentFromImage(url: string): Promise<string | null> {
  if (extractedColorCache.has(url)) {
    return Promise.resolve(extractedColorCache.get(url) ?? null);
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        const size = 16;
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          extractedColorCache.set(url, null);
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0, size, size);
        const pixels = ctx.getImageData(0, 0, size, size).data;

        let rSum = 0;
        let gSum = 0;
        let bSum = 0;
        let weightSum = 0;

        for (let i = 0; i < pixels.length; i += 4) {
          const r = pixels[i];
          const g = pixels[i + 1];
          const b = pixels[i + 2];
          const max = Math.max(r, g, b);
          const min = Math.min(r, g, b);
          const lum = (max + min) / 2;
          // Skip near-black and near-white pixels
          if (lum < 32 || lum > 225) continue;
          const sat = max === 0 ? 0 : (max - min) / max;
          const weight = 0.25 + sat * sat * 2.5;
          rSum += r * weight;
          gSum += g * weight;
          bSum += b * weight;
          weightSum += weight;
        }

        if (weightSum <= 0) {
          extractedColorCache.set(url, null);
          resolve(null);
          return;
        }

        const r = Math.min(255, Math.round(rSum / weightSum));
        const g = Math.min(255, Math.round(gSum / weightSum));
        const b = Math.min(255, Math.round(bSum / weightSum));
        const hex = `#${[r, g, b].map((c) => c.toString(16).padStart(2, "0")).join("")}`;
        extractedColorCache.set(url, hex);
        resolve(hex);
      } catch {
        extractedColorCache.set(url, null);
        resolve(null);
      }
    };
    img.onerror = () => {
      extractedColorCache.set(url, null);
      resolve(null);
    };
    img.src = url;
  });
}

/** Select up to ~11 well-spaced legend indices, prioritizing first, last, and year boundaries. */
function pickLegendIndices(periods: TimeMachinePeriod[], maxTicks = 11): number[] {
  const n = periods.length;
  if (n <= maxTicks) {
    return periods.map((_, i) => i);
  }
  const chosen = new Set<number>([0, n - 1]);
  const yearStarts: number[] = [];
  for (let i = 1; i < n - 1; i++) {
    if (periods[i].year !== periods[i - 1].year) {
      yearStarts.push(i);
    }
  }
  const minGap = Math.max(1, Math.floor(n / maxTicks));
  let lastPicked = 0;
  for (const idx of yearStarts) {
    if (idx - lastPicked >= minGap && n - 1 - idx >= Math.floor(minGap * 0.6)) {
      chosen.add(idx);
      lastPicked = idx;
    }
  }
  // If still sparse (e.g., 1-2 years of months), fill evenly
  if (chosen.size < Math.min(6, maxTicks)) {
    const step = (n - 1) / (maxTicks - 1);
    for (let k = 1; k < maxTicks - 1; k++) {
      chosen.add(Math.round(k * step));
    }
  }
  return Array.from(chosen).sort((a, b) => a - b);
}

function formatStreakLabel(streak: number, granularity: TimeMachineGranularity): string {
  const unit = granularity === "month" ? "Month" : granularity === "quarter" ? "Quarter" : "Year";
  return `${unit} ${streak} at #1`;
}

/** Single-line track title with continuous 360° wrapping marquee when it overflows its container. */
const MarqueeTitle: React.FC<{
  text: string;
  onClick: () => void;
}> = ({ text, onClick }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const measureRef = useRef<HTMLSpanElement | null>(null);
  const [isOverflowing, setIsOverflowing] = useState<boolean>(false);
  const [textWidth, setTextWidth] = useState<number>(0);

  useEffect(() => {
    const measure = () => {
      const container = containerRef.current;
      const span = measureRef.current;
      if (!container || !span) return;
      const w = span.scrollWidth;
      setTextWidth(w);
      setIsOverflowing(w > container.clientWidth + 2);
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (containerRef.current) ro.observe(containerRef.current);
    return () => ro.disconnect();
  }, [text]);

  const gapPx = 48;
  const durationSec = Math.max(5.5, Number(((textWidth + gapPx) / 55).toFixed(1)));

  return (
    <button
      type="button"
      onClick={onClick}
      title={`${text} — click to inspect track details`}
      style={{
        display: "block",
        width: "100%",
        background: "transparent",
        border: "none",
        padding: 0,
        textAlign: "left",
        color: "#faf6ef",
        fontFamily: "var(--font-serif)",
        fontSize: "clamp(22px, 3.2vh, 32px)",
        fontWeight: 700,
        lineHeight: 1.15,
        cursor: "pointer",
      }}
    >
      <div
        ref={containerRef}
        style={{
          position: "relative",
          width: "100%",
          overflow: "hidden",
          whiteSpace: "nowrap",
          maskImage: isOverflowing
            ? "linear-gradient(90deg, transparent 0%, #000 3%, #000 92%, transparent 100%)"
            : undefined,
          WebkitMaskImage: isOverflowing
            ? "linear-gradient(90deg, transparent 0%, #000 3%, #000 92%, transparent 100%)"
            : undefined,
        }}
      >
        {/* Hidden single-copy span used purely to measure true unwrapped text width */}
        <span
          ref={measureRef}
          aria-hidden="true"
          style={{
            position: "absolute",
            visibility: "hidden",
            pointerEvents: "none",
            whiteSpace: "nowrap",
          }}
        >
          {text}
        </span>

        {isOverflowing ? (
          <span
            key={text}
            className="tm-marquee-active"
            style={
              {
                "--tm-marquee-duration": `${durationSec}s`,
              } as React.CSSProperties
            }
          >
            <span style={{ paddingRight: gapPx }}>{text}</span>
            <span aria-hidden="true" style={{ paddingRight: gapPx }}>
              {text}
            </span>
          </span>
        ) : (
          <span style={{ display: "inline-block" }}>{text}</span>
        )}
      </div>
    </button>
  );
};

const SleeveCover: React.FC<{
  imageUrl: string | null;
  trackName: string;
  artistName: string;
  albumName: string;
  accent: string;
  size: number;
  isLoading?: boolean;
}> = ({ imageUrl, trackName, artistName, albumName, accent, size, isLoading = false }) => {
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(imageUrl);
  const [triedDemoFallback, setTriedDemoFallback] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);
  const [imgLoaded, setImgLoaded] = useState(false);
  const imgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    setResolvedUrl(imageUrl);
    setTriedDemoFallback(false);
    setImgFailed(false);
    if (imageUrl && imgRef.current && imgRef.current.complete && imgRef.current.naturalWidth > 0) {
      setImgLoaded(true);
    } else {
      setImgLoaded(false);
    }
  }, [imageUrl]);

  const showImage = Boolean(!isLoading && resolvedUrl && !imgFailed);
  const showSpinner = isLoading || (showImage && !imgLoaded);
  const initial = (trackName || artistName || "?").slice(0, 1).toUpperCase();

  return (
    <div
      style={{
        width: size,
        height: size,
        borderRadius: 10,
        position: "relative",
        overflow: "hidden",
        background: isLoading
          ? "linear-gradient(135deg, #1b1817 0%, #110f0e 100%)"
          : `linear-gradient(135deg, ${accent} 0%, #1c1917 75%, #0c0a09 100%)`,
        boxShadow: `0 22px 50px rgba(0,0,0,0.65), 0 0 38px ${accent}2e`,
        flexShrink: 0,
        userSelect: "none",
      }}
    >
      {showImage ? (
        <img
          key={resolvedUrl}
          ref={imgRef}
          src={resolvedUrl!}
          alt={`${trackName} by ${artistName}`}
          onLoad={() => setImgLoaded(true)}
          onError={() => {
            if (isDemoMode && !triedDemoFallback && imageUrl && imageUrl.startsWith("/api/artwork/image")) {
              setTriedDemoFallback(true);
              void resolveDemoFallbackArt(imageUrl).then((altUrl) => {
                if (altUrl) {
                  setResolvedUrl(altUrl);
                } else {
                  setImgFailed(true);
                  setImgLoaded(false);
                }
              });
              return;
            }
            setImgFailed(true);
            setImgLoaded(false);
          }}
          draggable={false}
          style={{
            width: "100%",
            height: "100%",
            objectFit: "cover",
            display: "block",
            opacity: imgLoaded ? 1 : 0,
            transition: "opacity 280ms ease",
          }}
        />
      ) : !isLoading ? (
        <>
          <div
            style={{
              position: "absolute",
              inset: "18%",
              borderRadius: "50%",
              border: "2px solid rgba(255,255,255,0.22)",
            }}
          />
          <div
            style={{
              position: "absolute",
              inset: 0,
              display: "grid",
              placeItems: "center",
              fontFamily: "var(--font-serif)",
              fontSize: Math.round(size * 0.34),
              fontWeight: 700,
              color: "rgba(250, 246, 239, 0.85)",
              textShadow: "0 4px 20px rgba(0,0,0,0.45)",
            }}
          >
            {initial}
          </div>
          <div
            style={{
              position: "absolute",
              left: 12,
              right: 12,
              bottom: 10,
              display: "flex",
              justifyContent: "space-between",
              gap: 8,
              color: "rgba(255,255,255,0.8)",
              fontSize: 10.5,
              fontWeight: 600,
              textShadow: "0 2px 6px rgba(0,0,0,0.7)",
            }}
          >
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {albumName || trackName}
            </span>
          </div>
        </>
      ) : null}

      {/* Dark frosted loading overlay while tab switches, Deezer resolves, or image decodes */}
      {showSpinner && (
        <div
          style={{
            position: "absolute",
            inset: 0,
            background: "rgba(16, 14, 13, 0.82)",
            display: "grid",
            placeItems: "center",
            color: "rgba(250, 246, 239, 0.52)",
          }}
        >
          <Loader2 size={24} className="tm-spin" />
        </div>
      )}
    </div>
  );
};

export const TimeMachineView: React.FC<TimeMachineViewProps> = ({
  activeDataset,
  isActive,
  cacheEpoch,
  onInspect,
  onGoToDatasets,
}) => {
  const [entity, setEntity] = useState<TimeMachineEntity>("track");
  const [granularity, setGranularity] = useState<TimeMachineGranularity>("month");
  const [metric, setMetric] = useState<TimeMachineMetric>("hours");
  const [data, setData] = useState<TimeMachineResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState<number>(0);

  // Always ordered Oldest -> Newest, starting at index 0 (earliest period)
  const [activeIdx, setActiveIdx] = useState<number>(0);
  const [journeyPlaying, setJourneyPlaying] = useState<boolean>(false);
  const [journeySpeedSec, setJourneySpeedSec] = useState<JourneySpeedSec>(10);
  const [extractedAccent, setExtractedAccent] = useState<string | null>(null);

  const lastWheelRef = useRef<number>(0);
  const carouselRef = useRef<HTMLDivElement | null>(null);
  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({ w: 960, h: 280 });
  const activePeriodRef = useRef<string | null>(null);
  const lastGranularityRef = useRef<TimeMachineGranularity>(granularity);
  const lastDatasetIdRef = useRef<number | undefined>(activeDataset?.id);
  const datasetId = activeDataset?.id;

  // Measure sleeve stage container so sleeves & horizontal spacing scale cleanly from 1280×620 to 2560×1320
  useEffect(() => {
    if (!isActive) return;
    const el = carouselRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 40 && rect.height > 40) {
        setStageSize((prev) =>
          Math.abs(prev.w - rect.width) > 2 || Math.abs(prev.h - rect.height) > 2
            ? { w: rect.width, h: rect.height }
            : prev
        );
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [isActive, data]);

  // Fetch Time Machine periods from Static Export
  useEffect(() => {
    if (!datasetId) {
      setData(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    const sameAxis =
      lastGranularityRef.current === granularity && lastDatasetIdRef.current === datasetId;
    const prevPeriodId = activePeriodRef.current;
    api
      .getTimeMachine(datasetId, { entity, granularity, metric })
      .then((res) => {
        if (cancelled) return;
        setData(res);
        lastGranularityRef.current = granularity;
        lastDatasetIdRef.current = datasetId;
        if (sameAxis && prevPeriodId) {
          const preservedIdx = res.periods.findIndex((p) => p.period === prevPeriodId);
          if (preservedIdx >= 0) {
            setActiveIdx(preservedIdx);
          } else {
            setActiveIdx((prev) => Math.min(prev, Math.max(0, res.periods.length - 1)));
          }
        } else {
          setActiveIdx(0);
        }
        setJourneyPlaying(false);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Failed to load Time Machine.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [datasetId, entity, granularity, metric, cacheEpoch, retryNonce]);

  const periods = useMemo(() => data?.periods ?? [], [data]);
  const clampedIdx = Math.min(activeIdx, Math.max(0, periods.length - 1));
  const current = periods[clampedIdx] ?? null;

  useEffect(() => {
    activePeriodRef.current = current?.period ?? null;
  }, [current?.period]);

  // Pause Journey Mode when leaving the tab
  useEffect(() => {
    if (!isActive) {
      setJourneyPlaying(false);
    }
  }, [isActive]);

  const {
    muted,
    audioState,
    deezerCovers,
    resolvedPreviewKeys,
    toggleMute,
    togglePlayPause,
    unlockAndPlay,
    prepareForJourney,
    seekToFraction,
  } = useTimeMachineAudio({
    periods,
    activeIdx: clampedIdx,
    datasetId,
    isActive,
  });

  // Artwork fallback chain:
  // - Artists: artist portrait -> top track album cover -> Deezer cover -> monogram
  // - Tracks / Genres: track_metadata.album_image_url -> Deezer album_image_url -> artist portrait -> monogram
  const resolveCover = useCallback(
    (period: TimeMachinePeriod): string | null => {
      const item = period.top_item || period.top_track;
      if (entity === "artist") {
        return (
          item.artist_image_url ||
          item.album_image_url ||
          deezerCovers[item.track_key] ||
          null
        );
      }
      return (
        item.album_image_url ||
        deezerCovers[item.track_key] ||
        item.artist_image_url ||
        null
      );
    },
    [deezerCovers, entity]
  );

  const isCoverPending = useCallback(
    (period: TimeMachinePeriod, offset: number): boolean => {
      if (loading) return true;
      // Wait for Deezer cover resolution on active + ±2 prefetched cards when local primary art is missing
      if (Math.abs(offset) > 2) return false;
      const item = period.top_item || period.top_track;
      if (entity === "artist") {
        return !item.artist_image_url && !item.album_image_url && !resolvedPreviewKeys[item.track_key];
      }
      return !item.album_image_url && !deezerCovers[item.track_key] && !resolvedPreviewKeys[item.track_key];
    },
    [loading, entity, deezerCovers, resolvedPreviewKeys]
  );

  const activeCoverUrl = current ? resolveCover(current) : null;
  const getValidBroadGenre = (g?: string | null): string | null =>
    g && g !== "Unclassified" ? g : null;
  const activeItemGenre = current
    ? getValidBroadGenre((current.top_item || current.top_track).primary_genre)
    : null;
  const fallbackGenreColor = current
    ? colorForGenre(activeItemGenre || current.top_genre || "Unclassified")
    : "#f59e0b";

  // Extract dominant accent color client-side from the active album cover (fallback to genre color)
  useEffect(() => {
    if (!activeCoverUrl) {
      setExtractedAccent(null);
      return;
    }
    let cancelled = false;
    extractAccentFromImage(activeCoverUrl).then((hex) => {
      if (!cancelled) setExtractedAccent(hex);
    });
    return () => {
      cancelled = true;
    };
  }, [activeCoverUrl]);

  const accent = extractedAccent || fallbackGenreColor;

  // Journey Mode auto-advance timer
  useEffect(() => {
    if (!journeyPlaying || !isActive || periods.length <= 1) return;
    const dwellMs =
      audioState.status === "unavailable" ? UNAVAILABLE_LINGER_MS : journeySpeedSec * 1000;
    const timer = window.setTimeout(() => {
      setActiveIdx((prev) => {
        if (prev >= periods.length - 1) {
          setJourneyPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, dwellMs);
    return () => window.clearTimeout(timer);
  }, [journeyPlaying, isActive, periods.length, clampedIdx, journeySpeedSec, audioState.status]);

  const handleToggleJourney = useCallback(() => {
    setJourneyPlaying((prev) => {
      const next = !prev;
      if (next) {
        // Always restart Audio Preview from 0:00 when starting Journey Mode
        if (clampedIdx >= periods.length - 1) {
          prepareForJourney();
          setActiveIdx(0);
        } else {
          unlockAndPlay();
        }
      }
      return next;
    });
  }, [clampedIdx, periods.length, prepareForJourney, unlockAndPlay]);

  // Keyboard navigation: Left/Right step cards, Space toggles Journey Mode
  useEffect(() => {
    if (!isActive || periods.length === 0) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (document.body.dataset.modalOpen === "true") return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        setJourneyPlaying(false);
        setActiveIdx((i) => Math.max(0, i - 1));
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        setJourneyPlaying(false);
        setActiveIdx((i) => Math.min(periods.length - 1, i + 1));
      } else if (e.key === " ") {
        e.preventDefault();
        handleToggleJourney();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isActive, periods.length, handleToggleJourney]);

  // Horizontal scroll (deltaX or Shift+wheel) over the horizontal sleeve carousel
  const handleHorizontalWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const horizontalDelta =
      Math.abs(e.deltaX) >= Math.abs(e.deltaY) ? e.deltaX : e.shiftKey ? e.deltaY : 0;
    if (Math.abs(horizontalDelta) < 6) return;
    e.preventDefault();
    const now = Date.now();
    if (now - lastWheelRef.current < 150) return;
    lastWheelRef.current = now;
    setJourneyPlaying(false);
    if (horizontalDelta > 0) {
      setActiveIdx((i) => Math.min(periods.length - 1, i + 1));
    } else {
      setActiveIdx((i) => Math.max(0, i - 1));
    }
  };

  const legendIndices = useMemo(() => pickLegendIndices(periods, 8), [periods]);

  // Empty / Loading / Error States
  if (!activeDataset || activeDataset.music_rows === 0) {
    return (
      <div
        style={{
          flex: 1,
          minHeight: 0,
          borderRadius: 20,
          background: "#100e0d",
          border: "1px solid rgba(255,245,230,0.09)",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 14,
          padding: 36,
          textAlign: "center",
          color: "#faf6ef",
        }}
      >
        <div style={{ fontFamily: "var(--font-serif)", fontSize: 28, fontStyle: "italic" }}>
          Time Machine
        </div>
        <p style={{ maxWidth: 440, color: "rgba(250,246,239,0.65)", margin: 0, lineHeight: 1.5 }}>
          Time Machine travels through your timestamped Spotify Extended Streaming History export.
          Import a Static Export dataset to explore your top tracks by month, quarter, or year.
        </p>
        <button
          className="btn btn-primary"
          onClick={onGoToDatasets}
          style={{ display: "inline-flex", alignItems: "center", gap: 8, marginTop: 6 }}
        >
          <Database size={15} />
          Import Static Export
        </button>
      </div>
    );
  }

  if (loading && !data) {
    return (
      <div className="loading-state" style={{ flex: 1, minHeight: 0 }}>
        Loading your listening eras...
      </div>
    );
  }

  if (error) {
    return (
      <div className="loading-state" style={{ flex: 1, minHeight: 0, flexDirection: "column", gap: 12 }} role="alert">
        <div style={{ fontWeight: 600 }}>Unable to load Time Machine</div>
        <div style={{ color: "var(--ink-muted)", fontSize: "var(--text-sm)" }}>{error}</div>
        <button type="button" className="btn btn-primary" onClick={() => setRetryNonce((n) => n + 1)}>
          Retry
        </button>
      </div>
    );
  }

  if (!current) {
    return (
      <div
        style={{
          flex: 1,
          minHeight: 0,
          borderRadius: 20,
          background: "#100e0d",
          border: "1px solid rgba(255,245,230,0.09)",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 12,
          color: "#faf6ef",
        }}
      >
        <div style={{ fontFamily: "var(--font-serif)", fontSize: 24, fontStyle: "italic" }}>
          No qualifying music plays found
        </div>
        <div style={{ color: "rgba(250,246,239,0.6)", fontSize: 13.5 }}>
          This dataset has no non-skipped music plays of at least 30 seconds.
        </div>
      </div>
    );
  }

  const topTrack = current.top_item || current.top_track;
  const readableAccent = ensureReadableOnDark(accent, "#100e0d", 4.8);
  const prefersReducedMotion =
    typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const dateRangeLabel =
    activeDataset.min_ts && activeDataset.max_ts
      ? `${activeDataset.min_ts.slice(0, 10)} → ${activeDataset.max_ts.slice(0, 10)}`
      : "";
  const maxByHeight = Math.max(128, Math.floor(stageSize.h - 56));
  const maxByWidth = Math.max(128, Math.floor(stageSize.w * 0.24));
  const sleeveSize = Math.min(340, Math.max(128, Math.min(maxByHeight, maxByWidth)));
  const stepX = Math.round(sleeveSize * 0.78);
  const extraGap = Math.round(sleeveSize * 0.18);

  return (
    <div
      className="tm-stage-shell"
      style={{
        position: "relative",
        flex: 1,
        minHeight: 0,
        height: "100%",
        borderRadius: 20,
        overflow: "hidden",
        background: "#100e0d",
        border: "1px solid rgba(255,245,230,0.09)",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        color: "#faf6ef",
      }}
    >
        {/* Dynamic album-art ambient glow */}
        <RefetchBar active={loading && Boolean(data)} label="Updating Time Machine" />
        <div
          aria-hidden="true"
          style={{
            position: "absolute",
            inset: 0,
            background: `radial-gradient(ellipse 68% 48% at 50% 34%, ${accent}34 0%, transparent 62%), linear-gradient(180deg, ${accent}12 0%, transparent 55%)`,
            pointerEvents: "none",
          }}
        />

        {/* Oversized Editorial Watermark Year */}
        <div
          style={{
            position: "absolute",
            right: 26,
            top: 52,
            fontFamily: "var(--font-serif)",
            fontSize: "clamp(96px, 14vh, 170px)",
            fontWeight: 700,
            lineHeight: 0.85,
            color: "rgba(250, 246, 239, 0.04)",
            pointerEvents: "none",
            userSelect: "none",
          }}
        >
          {current.year}
        </div>

        {/* Header */}
        <div
          className="tm-header"
          style={{
            position: "relative",
            zIndex: 2,
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            borderBottom: "1px solid rgba(250,246,239,0.1)",
            paddingBottom: 14,
            gap: 14,
            minWidth: 0,
          }}
        >
          <div style={{ display: "flex", alignItems: "baseline", gap: 10, minWidth: 0, flex: "1 1 0" }}>
            <span style={{ fontFamily: "var(--font-serif)", fontSize: 22, fontStyle: "italic", color: "#faf6ef", whiteSpace: "nowrap", flexShrink: 0 }}>
              Time Machine
            </span>
            <span
              className="tm-dataset-meta"
              title={`${activeDataset.name}${dateRangeLabel ? ` · ${dateRangeLabel}` : ""}`}
            >
              <span style={{ color: "rgba(250,246,239,0.22)", flexShrink: 0 }}>·</span>
              <span className="tm-dataset-name">{activeDataset.name}</span>
              {dateRangeLabel && <span className="tm-dataset-range mono">{dateRangeLabel}</span>}
            </span>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", flexShrink: 0 }}>
            {/* Entity Mode Tabs: Tracks | Artists | Genres */}
            <div
              style={{
                display: "inline-flex",
                padding: 3,
                borderRadius: 8,
                background: "rgba(250,246,239,0.05)",
                border: "1px solid rgba(250,246,239,0.1)",
                gap: 2,
              }}
            >
              {(
                [
                  { id: "track", label: "Tracks" },
                  { id: "artist", label: "Artists" },
                  { id: "genre", label: "Genres" },
                ] as { id: TimeMachineEntity; label: string }[]
              ).map((tab) => {
                const active = entity === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setEntity(tab.id)}
                    style={{
                      background: active ? `${accent}2c` : "transparent",
                      border: active ? `1px solid ${accent}66` : "1px solid transparent",
                      color: active ? "#faf6ef" : "rgba(250,246,239,0.7)",
                      borderRadius: 6,
                      padding: "4px 10px",
                      fontSize: 11.5,
                      fontWeight: active ? 700 : 500,
                      cursor: "pointer",
                      transition: "background-color 150ms ease-out, border-color 150ms ease-out, color 150ms ease-out",
                    }}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <span style={{ color: "rgba(250,246,239,0.2)" }}>|</span>

            <div style={{ display: "flex", gap: 6 }}>
              {(["month", "quarter", "year"] as TimeMachineGranularity[]).map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setGranularity(g)}
                  style={{
                    background: "transparent",
                    border: "none",
                    borderBottom: granularity === g ? `2px solid ${readableAccent}` : "2px solid transparent",
                    color: granularity === g ? "#faf6ef" : "rgba(250,246,239,0.68)",
                    padding: "4px 6px",
                    fontSize: 12,
                    fontWeight: 600,
                    textTransform: "uppercase",
                    letterSpacing: "0.08em",
                    cursor: "pointer",
                  }}
                >
                  {g}
                </button>
              ))}
            </div>

            <span style={{ color: "rgba(250,246,239,0.2)" }}>|</span>

            <button
              type="button"
              onClick={() => setMetric(metric === "hours" ? "plays" : "hours")}
              style={{
                background: "rgba(250,246,239,0.06)",
                border: "1px solid rgba(250,246,239,0.14)",
                color: "#faf6ef",
                borderRadius: 6,
                padding: "5px 10px",
                fontSize: 11.5,
                cursor: "pointer",
              }}
            >
              Ranked by: <strong>{metric === "hours" ? "Listening Time" : "Play Count"}</strong>
            </button>
          </div>
        </div>

        {/* Top Stage: Horizontal Perspective Sleeve Carousel (Oldest -> Newest) */}
        <div
          ref={carouselRef}
          onWheel={handleHorizontalWheel}
          title="Scroll horizontally (or Shift+wheel) over sleeves to browse periods"
          style={{
            position: "relative",
            zIndex: 2,
            flex: 1,
            minHeight: 150,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            paddingBottom: 24,
            perspective: 1100,
            margin: "6px 0 4px",
            cursor: "ew-resize",
          }}
        >
          {periods.map((p, idx) => {
            const offset = idx - clampedIdx;
            if (Math.abs(offset) > 3) return null;
            const isCenter = offset === 0;
            const translateX = offset * stepX + (offset > 0 ? extraGap : offset < 0 ? -extraGap : 0);
            const rotateY = offset === 0 ? 0 : offset < 0 ? 30 : -30;
            const scale = isCenter ? 1 : Math.max(0.62, 0.82 - Math.abs(offset) * 0.08);
            const halfW = (sleeveSize * scale) / 2;
            if (!isCenter && stageSize.w > 0 && Math.abs(translateX) + halfW > stageSize.w / 2 - 8) {
              return null;
            }
            const opacity = isCenter ? 1 : Math.max(0.22, 0.68 - Math.abs(offset) * 0.18);
            const itemPrimaryGenre = getValidBroadGenre((p.top_item || p.top_track).primary_genre);
            const cardAccent = isCenter
              ? accent
              : colorForGenre(itemPrimaryGenre || p.top_genre || "Unclassified");

            return (
              <button
                key={p.period}
                type="button"
                aria-label={
                  isCenter
                    ? `${p.label}: inspect ${(p.top_item || p.top_track).name}`
                    : `Jump to ${p.label}`
                }
                onClick={() => {
                  setJourneyPlaying(false);
                  const item = p.top_item || p.top_track;
                  if (isCenter) {
                    onInspect({
                      type: item.entity_type,
                      key: item.key,
                    });
                  } else {
                    setActiveIdx(idx);
                  }
                }}
                style={{
                  position: "absolute",
                  background: "transparent",
                  border: 0,
                  padding: 0,
                  transform: `translateX(${translateX}px) scale(${scale}) rotateY(${rotateY}deg)`,
                  zIndex: 10 - Math.abs(offset),
                  opacity,
                  transition: prefersReducedMotion
                    ? "opacity 160ms ease-out"
                    : "transform 420ms cubic-bezier(0.22, 1, 0.36, 1), opacity 320ms ease-out",
                  cursor: "pointer",
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                }}
              >
                <SleeveCover
                  imageUrl={resolveCover(p)}
                  trackName={(p.top_item || p.top_track).name}
                  artistName={(p.top_item || p.top_track).subtitle}
                  albumName={(p.top_item || p.top_track).secondary_label}
                  accent={cardAccent}
                  size={sleeveSize}
                  isLoading={isCoverPending(p, offset)}
                />
                {!isCenter && (
                  <div
                    className="mono"
                    style={{
                      marginTop: 8,
                      fontSize: 10.5,
                      color: "rgba(250,246,239,0.7)",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {p.short_label}
                  </div>
                )}
              </button>
            );
          })}
          <div
            style={{
              position: "absolute",
              bottom: 0,
              fontSize: 11,
              color: "rgba(250,246,239,0.62)",
              fontFamily: "var(--font-mono)",
            }}
          >
            ↔ Scroll horizontally or use ← / → · Space for Journey Mode
          </div>
        </div>

        {/* 2-Column Editorial Liner-Note Dossier Strip */}
        <div
          className="tm-dossier-wrap"
          style={{
            position: "relative",
            zIndex: 2,
            padding: "14px 0 14px",
            borderTop: "1px solid rgba(250,246,239,0.1)",
          }}
        >
          <div
            className={`tm-dossier-inner${loading && Boolean(data) ? " content-updating" : ""}`}
            aria-busy={loading && Boolean(data)}
          >
          {/* Left: Period Top Track Headline + Stats + Audio Preview */}
          <div style={{ display: "flex", flexDirection: "column", gap: 14, minWidth: 0 }}>
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 4 }}>
                <span
                  style={{
                    fontSize: 11.5,
                    fontWeight: 700,
                    letterSpacing: "0.14em",
                    textTransform: "uppercase",
                    color: readableAccent,
                  }}
                >
                  {current.label}
                </span>
                {activeItemGenre && entity !== "genre" && (
                  <Tooltip
                    content={
                      entity === "artist"
                        ? `${topTrack.name}'s primary broad genre`
                        : `${topTrack.artist_name}'s primary broad genre`
                    }
                  >
                    <span
                      style={{
                        fontSize: 11,
                        padding: "2px 8px",
                        borderRadius: 4,
                        background: `${accent}24`,
                        color: "var(--ink-primary)",
                      }}
                    >
                      {activeItemGenre}
                    </span>
                  </Tooltip>
                )}
                {current.streak_count >= 2 && (
                  <span
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 4,
                      fontSize: 11,
                      padding: "2px 8px",
                      borderRadius: 4,
                      background: "rgba(245, 158, 11, 0.18)",
                      border: "1px solid rgba(245, 158, 11, 0.35)",
                      color: "#fcd34d",
                      fontWeight: 600,
                    }}
                  >
                    <Flame size={11} />
                    {formatStreakLabel(current.streak_count, granularity)}
                  </span>
                )}
              </div>

              <MarqueeTitle
                text={topTrack.name}
                onClick={() => {
                  setJourneyPlaying(false);
                  onInspect({
                    type: topTrack.entity_type,
                    key: topTrack.key,
                  });
                }}
              />

              <div
                title={`${topTrack.subtitle}${topTrack.secondary_label ? ` — ${topTrack.secondary_label}` : ""}`}
                style={{
                  fontSize: 14.5,
                  color: "rgba(250,246,239,0.7)",
                  marginTop: 4,
                  whiteSpace: "nowrap",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                }}
              >
                {topTrack.subtitle}
                {topTrack.secondary_label ? (
                  <>
                    {" "}
                    — <span style={{ fontStyle: "italic" }}>{topTrack.secondary_label}</span>
                  </>
                ) : null}
              </div>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 22, flexWrap: "wrap" }}>
              <div>
                <div style={{ fontSize: 10.5, textTransform: "uppercase", letterSpacing: "0.08em", color: "rgba(250,246,239,0.68)" }}>
                  Time
                </div>
                <div className="mono" style={{ fontSize: 17, fontWeight: 700 }}>
                  {topTrack.hours.toFixed(1)} hrs
                </div>
              </div>
              <div>
                <div style={{ fontSize: 10.5, textTransform: "uppercase", letterSpacing: "0.08em", color: "rgba(250,246,239,0.68)" }}>
                  Plays
                </div>
                <div className="mono" style={{ fontSize: 17, fontWeight: 700 }}>
                  {topTrack.plays}
                </div>
              </div>
              <div>
                <div style={{ fontSize: 10.5, textTransform: "uppercase", letterSpacing: "0.08em", color: "rgba(250,246,239,0.68)" }}>
                  Era Share
                </div>
                <div className="mono" style={{ fontSize: 17, fontWeight: 700, color: readableAccent }}>
                  {topTrack.share_pct}%
                </div>
              </div>
              {entity !== "genre" && current.top_genre && current.top_genre !== "Unclassified" && (
                <div>
                  <div
                    style={{
                      fontSize: 10.5,
                      textTransform: "uppercase",
                      letterSpacing: "0.08em",
                      color: "rgba(250,246,239,0.68)",
                    }}
                  >
                    Top Genre
                  </div>
                  <Tooltip content={`Overall #1 broad genre across all listening in ${current.label}`}>
                    <button
                      type="button"
                      onClick={() => {
                        setJourneyPlaying(false);
                        onInspect({ type: "genre", key: current.top_genre! });
                      }}
                      style={{
                        background: "transparent",
                        border: "none",
                        padding: 0,
                        margin: 0,
                        fontSize: 15,
                        fontWeight: 600,
                        color: "var(--ink-primary)",
                        cursor: "pointer",
                        textDecoration: "underline",
                        textDecorationColor: "rgba(250,246,239,0.32)",
                        textUnderlineOffset: 3,
                      }}
                    >
                      {current.top_genre}
                    </button>
                  </Tooltip>
                </div>
              )}
            </div>

            {/* Inline Audio Preview Strip */}
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              {audioState.status === "blocked" ? (
                <button
                  type="button"
                  onClick={unlockAndPlay}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                    padding: "5px 12px",
                    borderRadius: 999,
                    border: `1px solid ${accent}`,
                    background: `${accent}28`,
                    color: "#faf6ef",
                    fontSize: 11.5,
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  <Volume2 size={13} />
                  Enable Audio Preview
                </button>
              ) : audioState.status === "unavailable" ? (
                <span
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                    padding: "5px 11px",
                    borderRadius: 999,
                    border: "1px solid rgba(250,246,239,0.14)",
                    color: "rgba(250,246,239,0.48)",
                    fontSize: 11.5,
                  }}
                >
                  <VolumeX size={13} />
                  No preview available
                </span>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setJourneyPlaying(false);
                      togglePlayPause();
                    }}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 6,
                      padding: "5px 11px",
                      borderRadius: 999,
                      border: `1px solid ${accent}66`,
                      background: muted || audioState.status === "paused" ? "transparent" : `${accent}24`,
                      color: "#faf6ef",
                      fontSize: 11.5,
                      cursor: "pointer",
                    }}
                  >
                    {audioState.status === "playing" ? <Pause size={12} /> : <Play size={12} />}
                    {audioState.status === "loading"
                      ? "Loading..."
                      : audioState.status === "playing"
                      ? "30s Preview"
                      : "Play Preview"}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setJourneyPlaying(false);
                      toggleMute();
                    }}
                    aria-label={muted ? "Unmute audio preview" : "Mute audio preview"}
                    title={muted ? "Unmute Audio Preview" : "Mute Audio Preview"}
                    style={{
                      background: "transparent",
                      border: "1px solid rgba(250,246,239,0.18)",
                      borderRadius: "50%",
                      width: 28,
                      height: 28,
                      display: "grid",
                      placeItems: "center",
                      color: muted ? "rgba(250,246,239,0.64)" : "#faf6ef",
                      cursor: "pointer",
                    }}
                  >
                    {muted ? <VolumeX size={13} aria-hidden="true" /> : <Volume2 size={13} aria-hidden="true" />}
                  </button>

                  <input
                    type="range"
                    aria-label="Audio preview position"
                    min={0}
                    max={100}
                    value={muted ? 0 : Math.round(audioState.progress)}
                    onChange={(e) => {
                      setJourneyPlaying(false);
                      seekToFraction(Number(e.target.value) / 100);
                    }}
                    style={{
                      flex: 1,
                      minWidth: 100,
                      accentColor: readableAccent,
                      cursor: "pointer",
                    }}
                  />
                </>
              )}

              {audioState.spotifyUrl && (
                <a
                  href={audioState.spotifyUrl}
                  target="_blank"
                  rel="noreferrer"
                  title="Open in Spotify"
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 4,
                    fontSize: 11,
                    color: "rgba(250,246,239,0.55)",
                    textDecoration: "none",
                  }}
                >
                  <ExternalLink size={12} />
                  Spotify
                </a>
              )}
            </div>
          </div>

          {/* Right: Always-Visible Liner-Note #2-#5 Runners-Up */}
          <div style={{ minWidth: 0 }}>
            <div
              style={{
                fontSize: 10.5,
                textTransform: "uppercase",
                letterSpacing: "0.1em",
                color: "rgba(250,246,239,0.48)",
                marginBottom: 8,
              }}
            >
              Also Defining {current.short_label}
            </div>
            {current.runners_up.length === 0 ? (
              <div style={{ fontSize: 12.5, color: "rgba(250,246,239,0.45)", fontStyle: "italic" }}>
                Only one qualifying {entity} in this period.
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {current.runners_up.map((r) => (
                  <button
                    key={r.key}
                    type="button"
                    onClick={() => {
                      setJourneyPlaying(false);
                      onInspect({
                        type: r.entity_type,
                        key: r.key,
                      });
                    }}
                    style={{
                      width: "100%",
                      background: "transparent",
                      border: "none",
                      borderBottom: "1px dashed rgba(250,246,239,0.08)",
                      display: "flex",
                      alignItems: "baseline",
                      justifyContent: "space-between",
                      gap: 12,
                      fontSize: 13,
                      padding: "5px 4px",
                      color: "#faf6ef",
                      cursor: "pointer",
                      textAlign: "left",
                    }}
                  >
                    <div style={{ display: "flex", gap: 10, minWidth: 0, alignItems: "baseline" }}>
                      <span className="mono" style={{ color: "rgba(250,246,239,0.4)", fontSize: 11.5 }}>
                        0{r.rank}
                      </span>
                      <span style={{ fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                        {r.name}
                      </span>
                      <span style={{ color: "rgba(250,246,239,0.5)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                        {r.subtitle}
                      </span>
                    </div>
                    <span className="mono" style={{ fontSize: 11.5, color: "rgba(250,246,239,0.6)", flexShrink: 0 }}>
                      {metric === "hours" ? `${r.hours.toFixed(1)}h` : `${r.plays}×`}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
          </div>
        </div>

        {/* Full-Width Bottom Scrubber + Subtle Period/Year Legend */}
        <div
          className="tm-scrubber-bar"
          style={{
            position: "relative",
            zIndex: 2,
            paddingTop: 14,
            borderTop: "1px solid rgba(250,246,239,0.1)",
            display: "flex",
            alignItems: "center",
            gap: 16,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
            <button
              type="button"
              onClick={handleToggleJourney}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 7,
                padding: "9px 15px",
                borderRadius: 8,
                border: "none",
                background: "#faf6ef",
                color: "#100e0d",
                fontWeight: 700,
                fontSize: 12.5,
                cursor: "pointer",
              }}
            >
              {journeyPlaying ? <Pause size={14} /> : <Play size={14} />}
              {journeyPlaying ? "Pause Journey" : "Play Journey"}
            </button>

            <select
              aria-label="Journey Mode snippet duration"
              value={journeySpeedSec}
              onChange={(e) => setJourneySpeedSec(Number(e.target.value) as JourneySpeedSec)}
              title="Seconds per period in Journey Mode"
              style={{
                background: "rgba(250,246,239,0.06)",
                border: "1px solid rgba(250,246,239,0.14)",
                color: "#faf6ef",
                borderRadius: 7,
                padding: "7px 8px",
                fontSize: 11.5,
                fontFamily: "var(--font-mono)",
                cursor: "pointer",
              }}
            >
              {JOURNEY_SPEEDS.map((s) => (
                <option key={s} value={s} style={{ background: "#181513", color: "#faf6ef" }}>
                  {s === 30 ? "Full 30s" : `${s}s`}
                </option>
              ))}
            </select>
          </div>

          <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 5, minWidth: 0, overflow: "hidden" }}>
            <input
              type="range"
              aria-label="Timeline period scrubber"
              min={0}
              max={Math.max(0, periods.length - 1)}
              value={clampedIdx}
              onChange={(e) => {
                setJourneyPlaying(false);
                setActiveIdx(Number(e.target.value));
              }}
              style={{ width: "100%", accentColor: accent, cursor: "pointer", margin: 0 }}
            />

            {/* Subtle Period / Year Legend */}
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: 6,
                overflow: "hidden",
                fontFamily: "var(--font-mono)",
                fontSize: 10.5,
                color: "rgba(250,246,239,0.42)",
              }}
            >
              {legendIndices.map((idx) => {
                const p = periods[idx];
                const isCurrent = idx === clampedIdx;
                const isYearBoundary = idx === 0 || p.year !== periods[idx - 1].year;
                return (
                  <button
                    key={p.period}
                    type="button"
                    onClick={() => {
                      setJourneyPlaying(false);
                      setActiveIdx(idx);
                    }}
                    style={{
                      background: "transparent",
                      border: "none",
                      padding: "2px 2px",
                      cursor: "pointer",
                      fontFamily: "inherit",
                      fontSize: "inherit",
                      color: isCurrent
                        ? "#faf6ef"
                        : isYearBoundary
                        ? "rgba(250,246,239,0.68)"
                        : "rgba(250,246,239,0.36)",
                      fontWeight: isCurrent ? 700 : isYearBoundary ? 600 : 400,
                      borderBottom: isCurrent ? `2px solid ${accent}` : "2px solid transparent",
                      whiteSpace: "nowrap",
                      flexShrink: 0,
                    }}
                  >
                    {p.short_label}
                  </button>
                );
              })}
            </div>
          </div>

          <div style={{ textAlign: "right", flexShrink: 0, minWidth: 104, paddingLeft: 10, whiteSpace: "nowrap" }}>
            <div className="mono" style={{ fontSize: 12, color: "rgba(250,246,239,0.78)", fontWeight: 600 }}>
              {clampedIdx + 1} / {periods.length}
            </div>
            <div style={{ fontSize: 10, color: "rgba(250,246,239,0.4)", marginTop: 2 }}>
              Oldest → Newest
            </div>
          </div>
        </div>
      </div>
  );
};
