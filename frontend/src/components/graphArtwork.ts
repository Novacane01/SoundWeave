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

/** Preloads node portraits and genre mosaic images without failing on CDNs lacking CORS headers. */
export function useGraphImageCache(
  nodes: GraphNode[] | undefined,
  onImageLoaded: () => void
): React.MutableRefObject<ImageCacheMap> {
  const cacheRef = useRef<ImageCacheMap>(new Map());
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

    for (const n of nodes) {
      const urls = new Set<string>();
      if (n.image_url) urls.add(n.image_url);
      if (n.image_urls) {
        for (const u of n.image_urls) {
          if (u) urls.add(u);
        }
      }
      for (const url of urls) {
        if (cacheRef.current.has(url)) continue;
        const img = new Image();
        img.decoding = "async";
        img.onload = () => {
          cacheRef.current.set(url, img);
          scheduleRedraw();
        };
        img.onerror = () => {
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
  } = opts;

  const safeK = Math.max(0.42, zoomK);
  const readyImgs = getReadyImages(node, imgCache);

  ctx.save();
  ctx.globalAlpha = alpha;

  // Outer aura ring for focused / hovered / search match
  if (isFocused || isHovered || isSearchHit) {
    ctx.beginPath();
    ctx.arc(x, y, radius + (isFocused ? 8 : 5) / Math.sqrt(safeK), 0, Math.PI * 2);
    ctx.fillStyle = isFocused ? `${ringColor}48` : `${ringColor}36`;
    ctx.fill();
  }

  // Clipped circular interior
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();

  if (nodeType === "genre" && readyImgs.length >= 2) {
    // 2x2 mosaic (4 images) or 2-panel split (2–3 images) from locally cached top-artist portraits
    if (readyImgs.length >= 4) {
      drawCoverImage(ctx, readyImgs[0], x - radius, y - radius, radius, radius);
      drawCoverImage(ctx, readyImgs[1], x, y - radius, radius, radius);
      drawCoverImage(ctx, readyImgs[2], x - radius, y, radius, radius);
      drawCoverImage(ctx, readyImgs[3], x, y, radius, radius);
      ctx.strokeStyle = "rgba(8, 11, 15, 0.72)";
      ctx.lineWidth = Math.max(0.8, 1.3 / Math.sqrt(safeK));
      ctx.beginPath();
      ctx.moveTo(x, y - radius);
      ctx.lineTo(x, y + radius);
      ctx.moveTo(x - radius, y);
      ctx.lineTo(x + radius, y);
      ctx.stroke();
    } else {
      drawCoverImage(ctx, readyImgs[0], x - radius, y - radius, radius, radius * 2);
      drawCoverImage(ctx, readyImgs[1], x, y - radius, radius, radius * 2);
      ctx.strokeStyle = "rgba(8, 11, 15, 0.72)";
      ctx.lineWidth = Math.max(0.8, 1.3 / Math.sqrt(safeK));
      ctx.beginPath();
      ctx.moveTo(x, y - radius);
      ctx.lineTo(x, y + radius);
      ctx.stroke();
    }
  } else if (readyImgs.length >= 1) {
    drawCoverImage(ctx, readyImgs[0], x - radius, y - radius, radius * 2, radius * 2);
  } else if (nodeType === "genre") {
    // Stylized vinyl disc fallback for genres with no cached artist portraits
    const grad = ctx.createRadialGradient(x - radius * 0.3, y - radius * 0.3, radius * 0.15, x, y, radius);
    grad.addColorStop(0, ringColor);
    grad.addColorStop(1, "#0f172a");
    ctx.fillStyle = grad;
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);

    ctx.strokeStyle = "rgba(255,255,255,0.22)";
    ctx.lineWidth = Math.max(0.8, radius * 0.06);
    ctx.beginPath();
    ctx.arc(x, y, radius * 0.62, 0, Math.PI * 2);
    ctx.stroke();

    if (radius * safeK >= 10) {
      const letters = node.label
        .split(/\s+/)
        .map((w) => w[0])
        .join("")
        .slice(0, 2)
        .toUpperCase();
      ctx.fillStyle = "#ffffff";
      ctx.font = `700 ${Math.max(8, radius * 0.72)}px "Space Grotesk", Inter, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(letters || "G", x, y + 0.5);
    }
  } else {
    // Crisp monogram fallback for un-enriched artists/tracks
    const grad = ctx.createLinearGradient(x - radius, y - radius, x + radius, y + radius);
    grad.addColorStop(0, ringColor);
    grad.addColorStop(1, "#111827");
    ctx.fillStyle = grad;
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);

    if (radius * safeK >= 9) {
      const initials = node.label
        .split(/\s+/)
        .map((w) => w[0])
        .join("")
        .slice(0, 2)
        .toUpperCase();
      ctx.fillStyle = "#f8fafc";
      ctx.font = `700 ${Math.max(8, radius * 0.76)}px "Space Grotesk", Inter, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(initials || "?", x, y + 0.5);
    }
  }
  ctx.restore();

  // Colored cluster/genre ring border
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.lineWidth = (isFocused ? 3.2 : isHovered ? 2.6 : 1.9) / Math.sqrt(safeK);
  ctx.strokeStyle = isFocused || isHovered || isSearchHit ? "#ffffff" : ringColor;
  ctx.stroke();

  if (isFocused) {
    ctx.beginPath();
    ctx.arc(x, y, Math.max(2, radius - 2.2 / Math.sqrt(safeK)), 0, Math.PI * 2);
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
    const ly = y + radius + (isFocused ? 6 : 4) / Math.sqrt(safeK);
    const tw = ctx.measureText(text).width;
    const padX = 5;
    const padY = 2;

    ctx.fillStyle = isFocused ? "rgba(10, 15, 24, 0.94)" : "rgba(8, 11, 15, 0.84)";
    ctx.beginPath();
    ctx.roundRect(x - tw / 2 - padX, ly - padY, tw + padX * 2, fontSize + padY * 2 + 1, 5);
    ctx.fill();

    if (isFocused) {
      ctx.strokeStyle = `${ringColor}aa`;
      ctx.lineWidth = 1 / Math.sqrt(safeK);
      ctx.stroke();
    }

    ctx.fillStyle = isFocused || isHovered ? "#ffffff" : "#e2e8f0";
    ctx.fillText(text, x, ly);
  }

  ctx.restore();
}
