import { useEffect, useRef } from "react";
import { colorForCommunity, colorForGenre } from "../colors";
import type { GraphNode } from "../types";

export type ImageCacheMap = Map<string, HTMLImageElement | "error">;

export function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

/** Distance from point (px, py) to segment (x1, y1)-(x2, y2). */
export function distToSegment(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

/** Point on quadratic bezier curve at parameter t in [0, 1]. */
export function quadPoint(
  x0: number,
  y0: number,
  cx: number,
  cy: number,
  x1: number,
  y1: number,
  t: number
): { x: number; y: number } {
  const mt = 1 - t;
  return {
    x: mt * mt * x0 + 2 * mt * t * cx + t * t * x1,
    y: mt * mt * y0 + 2 * mt * t * cy + t * t * y1,
  };
}

export function getNodeRingColor(node: GraphNode, colorBy: "community" | "genre"): string {
  if (colorBy === "genre" && node.primary_genre && node.primary_genre !== "Unclassified") {
    return colorForGenre(node.primary_genre);
  }
  return colorForCommunity(node.community);
}

export function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "").trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  return `rgba(52, 199, 123, ${alpha})`;
}

function traceOrganicWavePath(
  ctx: CanvasRenderingContext2D,
  opts: {
    x: number;
    y: number;
    baseRadius: number;
    amplitude: number;
    timeSec: number;
    phaseOffset: number;
    direction: number;
    segments?: number;
  }
) {
  const { x, y, baseRadius, amplitude, timeSec, phaseOffset, direction, segments = 64 } = opts;
  const pts: Array<{ px: number; py: number }> = [];
  for (let i = 0; i < segments; i++) {
    const theta = (i / segments) * Math.PI * 2;
    const wave =
      0.46 * Math.sin(3 * theta - direction * 2.9 * timeSec + phaseOffset) +
      0.34 * Math.sin(5 * theta + direction * 4.1 * timeSec - phaseOffset * 0.7) +
      0.20 * Math.sin(7 * theta - direction * 5.4 * timeSec + phaseOffset * 1.3);
    const r = baseRadius + amplitude * wave;
    pts.push({
      px: x + Math.cos(theta) * r,
      py: y + Math.sin(theta) * r,
    });
  }
  ctx.beginPath();
  for (let i = 0; i < segments; i++) {
    const curr = pts[i];
    const next = pts[(i + 1) % segments];
    const midX = (curr.px + next.px) * 0.5;
    const midY = (curr.py + next.py) * 0.5;
    if (i === 0) {
      const prev = pts[segments - 1];
      ctx.moveTo((prev.px + curr.px) * 0.5, (prev.py + curr.py) * 0.5);
    }
    ctx.quadraticCurveTo(curr.px, curr.py, midX, midY);
  }
  ctx.closePath();
}

/**
 * Draws a node-colored organic sound/waveform bubble around an actively playing Entity node.
 */
export function drawAudioWaveformBubble(
  ctx: CanvasRenderingContext2D,
  opts: {
    x: number;
    y: number;
    radius: number;
    color: string;
    timeSec: number;
    zoomK: number;
    prominent?: boolean;
  }
) {
  const { x, y, radius, color, timeSec, zoomK, prominent = false } = opts;
  const invSqrtK = 1 / Math.sqrt(Math.max(0.45, zoomK));
  const breathe = 0.5 + 0.5 * Math.sin(timeSec * 3.1);

  const innerBase = radius + (prominent ? 9.5 : 7.5) * invSqrtK + breathe * 2.5 * invSqrtK;
  const innerAmp = (prominent ? 5.2 : 4.0) * invSqrtK;
  const outerBase = radius + (prominent ? 17.0 : 13.5) * invSqrtK + (1 - breathe) * 3.0 * invSqrtK;
  const outerAmp = (prominent ? 6.4 : 4.8) * invSqrtK;

  ctx.save();

  // 1. Soft radial glow backdrop in node color
  const glowR = outerBase + outerAmp + 6 * invSqrtK;
  const grad = ctx.createRadialGradient(x, y, radius * 0.85, x, y, glowR);
  grad.addColorStop(0, hexToRgba(color, 0.34));
  grad.addColorStop(0.65, hexToRgba(color, 0.14));
  grad.addColorStop(1, hexToRgba(color, 0));
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(x, y, glowR, 0, Math.PI * 2);
  ctx.fill();

  // 2. Outer counter-rotating translucent sound-wave bubble
  traceOrganicWavePath(ctx, {
    x,
    y,
    baseRadius: outerBase,
    amplitude: outerAmp,
    timeSec,
    phaseOffset: 1.4,
    direction: -1,
  });
  ctx.fillStyle = hexToRgba(color, 0.11);
  ctx.fill();
  ctx.strokeStyle = hexToRgba(color, 0.42 + 0.18 * (1 - breathe));
  ctx.lineWidth = (prominent ? 1.7 : 1.4) * invSqrtK;
  ctx.stroke();

  // 3. Inner primary undulating waveform bubble
  traceOrganicWavePath(ctx, {
    x,
    y,
    baseRadius: innerBase,
    amplitude: innerAmp,
    timeSec,
    phaseOffset: 0,
    direction: 1,
  });
  ctx.fillStyle = hexToRgba(color, 0.22);
  ctx.fill();
  ctx.strokeStyle = hexToRgba(color, 0.85);
  ctx.lineWidth = (prominent ? 2.4 : 2.0) * invSqrtK;
  ctx.stroke();

  ctx.restore();
}

/** Preloads node portraits and genre mosaic images without failing on CDNs lacking CORS headers. */
const ARTWORK_ERROR_RETRY_MS = 60_000;

export function useGraphImageCache(
  nodes: GraphNode[] | undefined,
  onImageLoaded: () => void
): React.MutableRefObject<ImageCacheMap> {
  const cacheRef = useRef<ImageCacheMap>(new Map());
  const failedAtRef = useRef<Map<string, number>>(new Map());
  const cbRef = useRef(onImageLoaded);
  cbRef.current = onImageLoaded;
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    if (!nodes) return;

    const scheduleRedraw = () => {
      if (rafRef.current !== null) return;
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null;
        cbRef.current();
      });
    };

    const now = Date.now();
    for (const n of nodes) {
      const urls = new Set<string>();
      if (n.image_url) urls.add(n.image_url);
      if (n.image_urls) {
        for (const u of n.image_urls) {
          if (u) urls.add(u);
        }
      }
      for (const url of urls) {
        const existing = cacheRef.current.get(url);
        if (existing && existing !== "error") continue;
        if (existing === "error") {
          const failedAt = failedAtRef.current.get(url) ?? 0;
          if (now - failedAt < ARTWORK_ERROR_RETRY_MS) continue;
          cacheRef.current.delete(url);
        }
        const img = new Image();
        img.decoding = "async";
        img.onload = () => {
          failedAtRef.current.delete(url);
          cacheRef.current.set(url, img);
          scheduleRedraw();
        };
        img.onerror = () => {
          failedAtRef.current.set(url, Date.now());
          cacheRef.current.set(url, "error");
        };
        img.src = url;
      }
    }

    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [nodes]);

  return cacheRef;
}

function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number
) {
  const imgAspect = img.naturalWidth / Math.max(1, img.naturalHeight);
  const boxAspect = dw / Math.max(1, dh);
  let sx = 0;
  let sy = 0;
  let sw = img.naturalWidth;
  let sh = img.naturalHeight;
  if (imgAspect > boxAspect) {
    sw = img.naturalHeight * boxAspect;
    sx = (img.naturalWidth - sw) / 2;
  } else {
    sh = img.naturalWidth / boxAspect;
    sy = (img.naturalHeight - sh) / 2;
  }
  ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
}

function getReadyImages(node: GraphNode, imgCache: ImageCacheMap): HTMLImageElement[] {
  const candidates =
    node.image_urls && node.image_urls.length > 0
      ? node.image_urls
      : node.image_url
      ? [node.image_url]
      : [];
  const ready: HTMLImageElement[] = [];
  for (const url of candidates) {
    const entry = imgCache.get(url);
    if (entry && entry !== "error" && entry.complete && entry.naturalWidth > 0) {
      ready.push(entry);
    }
  }
  return ready;
}

/** Draws circular Node Artwork (portrait, album art, 2x2 genre mosaic, or monogram fallback) + colored ring. */
export function drawEntityNode(
  ctx: CanvasRenderingContext2D,
  opts: {
    x: number;
    y: number;
    radius: number;
    node: GraphNode;
    nodeType: "artist" | "track" | "genre";
    ringColor: string;
    imgCache: ImageCacheMap;
    isFocused: boolean;
    isHovered: boolean;
    isSearchHit: boolean;
    alpha: number;
    zoomK: number;
    showLabel: boolean;
    labelMaxChars?: number;
    hoverProgress?: number;
    scale?: number;
  }
) {
  const {
    x,
    y,
    radius,
    node,
    nodeType,
    ringColor,
    imgCache,
    isFocused,
    isHovered,
    isSearchHit,
    alpha,
    zoomK,
    showLabel,
    labelMaxChars = 22,
    hoverProgress,
    scale = 1,
  } = opts;

  const safeK = Math.max(0.42, zoomK);
  const readyImgs = getReadyImages(node, imgCache);
  const hp = hoverProgress ?? (isHovered ? 1 : 0);
  const visualRadius = Math.max(2, radius * scale);

  ctx.save();
  ctx.globalAlpha = alpha;

  // Outer aura ring for focused / hovered / search match
  if (isFocused || isSearchHit || hp > 0.01) {
    const auraStrength = isFocused ? 0.28 : isSearchHit ? 0.22 : 0.22 * hp;
    const auraPad = (isFocused ? 8 : 3.5 + 2.5 * hp) / Math.sqrt(safeK);
    ctx.beginPath();
    ctx.arc(x, y, visualRadius + auraPad, 0, Math.PI * 2);
    ctx.fillStyle = hexToRgba(ringColor, auraStrength);
    ctx.fill();
  }

  // Clipped circular interior
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, visualRadius, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();

  if (nodeType === "genre" && readyImgs.length >= 2) {
    // 2x2 mosaic (4 images) or 2-panel split (2–3 images) from locally cached top-artist portraits
    if (readyImgs.length >= 4) {
      drawCoverImage(ctx, readyImgs[0], x - visualRadius, y - visualRadius, visualRadius, visualRadius);
      drawCoverImage(ctx, readyImgs[1], x, y - visualRadius, visualRadius, visualRadius);
      drawCoverImage(ctx, readyImgs[2], x - visualRadius, y, visualRadius, visualRadius);
      drawCoverImage(ctx, readyImgs[3], x, y, visualRadius, visualRadius);
      ctx.strokeStyle = "rgba(14, 13, 12, 0.72)";
      ctx.lineWidth = Math.max(0.8, 1.3 / Math.sqrt(safeK));
      ctx.beginPath();
      ctx.moveTo(x, y - visualRadius);
      ctx.lineTo(x, y + visualRadius);
      ctx.moveTo(x - visualRadius, y);
      ctx.lineTo(x + visualRadius, y);
      ctx.stroke();
    } else {
      drawCoverImage(ctx, readyImgs[0], x - visualRadius, y - visualRadius, visualRadius, visualRadius * 2);
      drawCoverImage(ctx, readyImgs[1], x, y - visualRadius, visualRadius, visualRadius * 2);
      ctx.strokeStyle = "rgba(14, 13, 12, 0.72)";
      ctx.lineWidth = Math.max(0.8, 1.3 / Math.sqrt(safeK));
      ctx.beginPath();
      ctx.moveTo(x, y - visualRadius);
      ctx.lineTo(x, y + visualRadius);
      ctx.stroke();
    }
  } else if (readyImgs.length >= 1) {
    drawCoverImage(ctx, readyImgs[0], x - visualRadius, y - visualRadius, visualRadius * 2, visualRadius * 2);
  } else if (nodeType === "genre") {
    // Stylized vinyl disc fallback for genres with no cached artist portraits
    const grad = ctx.createRadialGradient(
      x - visualRadius * 0.3,
      y - visualRadius * 0.3,
      visualRadius * 0.15,
      x,
      y,
      visualRadius
    );
    grad.addColorStop(0, ringColor);
    grad.addColorStop(1, "#1b1917");
    ctx.fillStyle = grad;
    ctx.fillRect(x - visualRadius, y - visualRadius, visualRadius * 2, visualRadius * 2);

    ctx.strokeStyle = "rgba(245, 241, 234, 0.22)";
    ctx.lineWidth = Math.max(0.8, visualRadius * 0.06);
    ctx.beginPath();
    ctx.arc(x, y, visualRadius * 0.62, 0, Math.PI * 2);
    ctx.stroke();

    if (visualRadius * safeK >= 10) {
      const letters = node.label
        .split(/\s+/)
        .map((w) => w[0])
        .join("")
        .slice(0, 2)
        .toUpperCase();
      ctx.fillStyle = "#f5f1ea";
      ctx.font = `700 ${Math.max(8, visualRadius * 0.72)}px Inter, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(letters || "G", x, y + 0.5);
    }
  } else {
    // Crisp monogram fallback for un-enriched artists/tracks
    const grad = ctx.createLinearGradient(
      x - visualRadius,
      y - visualRadius,
      x + visualRadius,
      y + visualRadius
    );
    grad.addColorStop(0, ringColor);
    grad.addColorStop(1, "#1b1917");
    ctx.fillStyle = grad;
    ctx.fillRect(x - visualRadius, y - visualRadius, visualRadius * 2, visualRadius * 2);

    if (visualRadius * safeK >= 9) {
      const initials = node.label
        .split(/\s+/)
        .map((w) => w[0])
        .join("")
        .slice(0, 2)
        .toUpperCase();
      ctx.fillStyle = "#f5f1ea";
      ctx.font = `700 ${Math.max(8, visualRadius * 0.76)}px Inter, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(initials || "?", x, y + 0.5);
    }
  }
  ctx.restore();

  // Colored cluster/genre ring border
  ctx.beginPath();
  ctx.arc(x, y, visualRadius, 0, Math.PI * 2);
  ctx.lineWidth = (isFocused ? 3.2 : 1.9 + 0.75 * hp) / Math.sqrt(safeK);
  ctx.strokeStyle = isFocused || isHovered || isSearchHit ? "#ffffff" : ringColor;
  ctx.stroke();

  if (isFocused) {
    ctx.beginPath();
    ctx.arc(x, y, Math.max(2, visualRadius - 2.2 / Math.sqrt(safeK)), 0, Math.PI * 2);
    ctx.lineWidth = 1.6 / Math.sqrt(safeK);
    ctx.strokeStyle = ringColor;
    ctx.stroke();
  }

  // Label pill underneath
  if (showLabel && alpha > 0.25) {
    const fontSize = Math.max(9.5, Math.min(13.5, (isFocused ? 13 : 11) / Math.pow(safeK, 0.35)));
    ctx.font = `${isFocused || isHovered ? "700" : "500"} ${fontSize}px Inter, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    const text =
      node.label.length > labelMaxChars ? `${node.label.slice(0, labelMaxChars - 1)}…` : node.label;
    const ly = y + visualRadius + (isFocused ? 6 : 4) / Math.sqrt(safeK);
    const tw = ctx.measureText(text).width;
    const padX = 5;
    const padY = 2;

    ctx.fillStyle = isFocused ? "rgba(21, 20, 18, 0.96)" : "rgba(14, 13, 12, 0.86)";
    ctx.beginPath();
    ctx.roundRect(x - tw / 2 - padX, ly - padY, tw + padX * 2, fontSize + padY * 2 + 1, 5);
    ctx.fill();

    if (isFocused) {
      ctx.strokeStyle = `${ringColor}aa`;
      ctx.lineWidth = 1 / Math.sqrt(safeK);
      ctx.stroke();
    }

    ctx.fillStyle = isFocused || isHovered ? "#f5f1ea" : "#dcd5ca";
    ctx.fillText(text, x, ly);
  }

  ctx.restore();
}
