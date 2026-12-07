import React, { useEffect, useState } from "react";
import { isDemoMode } from "../api";

interface ArtworkImgProps {
  src?: string | null;
  alt?: string;
  fallbackLabel?: string;
  fallbackNode?: React.ReactNode;
  className?: string;
  placeholderClassName?: string;
  style?: React.CSSProperties;
  placeholderStyle?: React.CSSProperties;
  ariaHidden?: boolean;
}

const demoItunesArtCache = new Map<string, string | null>();
const demoItunesArtInFlight = new Map<string, Promise<string | null>>();

function cleanSearchTerm(raw: string): string {
  return raw
    .replace(/[/:()[\]"]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export async function resolveDemoFallbackArt(src: string): Promise<string | null> {
  if (!src.startsWith("/api/artwork/image")) return null;
  if (demoItunesArtCache.has(src)) {
    return demoItunesArtCache.get(src) ?? null;
  }
  const existing = demoItunesArtInFlight.get(src);
  if (existing) return existing;

  const task = (async (): Promise<string | null> => {
    try {
      const parsed = new URL(src, "https://demo.local");
      const entityType = (parsed.searchParams.get("type") || "artist").toLowerCase();
      const name = (parsed.searchParams.get("name") || "").trim();
      const artist = (parsed.searchParams.get("artist") || "").trim();
      if (!name) return null;

      const term = cleanSearchTerm(entityType === "artist" ? name : artist ? `${artist} ${name}` : name);
      const entity = entityType === "album" ? "album" : "song";
      const resp = await fetch(
        `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&media=music&entity=${entity}&limit=5`
      );
      if (!resp.ok) return null;
      const data = (await resp.json()) as {
        results?: { artworkUrl100?: string; artworkUrl60?: string }[];
      };
      const rawUrl = data.results?.[0]?.artworkUrl100 || data.results?.[0]?.artworkUrl60 || null;
      const upgraded = rawUrl ? rawUrl.replace(/\/\d+x\d+bb\.(jpg|png|webp)$/i, "/600x600bb.jpg") : null;
      demoItunesArtCache.set(src, upgraded);
      return upgraded;
    } catch {
      demoItunesArtCache.set(src, null);
      return null;
    } finally {
      demoItunesArtInFlight.delete(src);
    }
  })();

  demoItunesArtInFlight.set(src, task);
  return task;
}

/**
 * Renders an artwork <img> with automatic monogram / icon fallback on 404 or load failure,
 * resetting cleanly whenever `src` changes. In Demo Mode, falls back once to an ephemeral
 * iTunes Search artwork lookup if `/api/artwork/image` is unavailable or rate-limited.
 */
export const ArtworkImg: React.FC<ArtworkImgProps> = ({
  src,
  alt = "",
  fallbackLabel,
  fallbackNode,
  className = "thumb",
  placeholderClassName = "thumb-placeholder",
  style,
  placeholderStyle,
  ariaHidden = true,
}) => {
  const [resolvedSrc, setResolvedSrc] = useState<string | null | undefined>(src);
  const [triedDemoFallback, setTriedDemoFallback] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setResolvedSrc(src);
    setTriedDemoFallback(false);
    setFailed(false);
  }, [src]);

  const handleImgError = () => {
    if (isDemoMode && !triedDemoFallback && src && src.startsWith("/api/artwork/image")) {
      setTriedDemoFallback(true);
      void resolveDemoFallbackArt(src).then((altUrl) => {
        if (altUrl) {
          setResolvedSrc(altUrl);
        } else {
          setFailed(true);
        }
      });
      return;
    }
    setFailed(true);
  };

  if (!resolvedSrc || failed) {
    const initial = (fallbackLabel || alt || "?").trim().slice(0, 1).toUpperCase() || "?";
    return (
      <div
        className={placeholderClassName}
        style={placeholderStyle || style}
        aria-hidden={ariaHidden}
      >
        {fallbackNode ?? initial}
      </div>
    );
  }

  return (
    <img
      src={resolvedSrc}
      alt={alt}
      aria-hidden={ariaHidden}
      className={className}
      style={style}
      loading="lazy"
      onError={handleImgError}
    />
  );
};
