export const GENRE_COLOR_MAP: Record<string, string> = {
  "Indie & Alternative": "#34c77b",
  "Rock": "#e8844c",
  "Pop": "#e072a4",
  "Hip-Hop & Rap": "#e2b94b",
  "Electronic": "#5fa8d3",
  "R&B & Soul": "#b57edc",
  "Jazz": "#4db6ac",
  "Metal": "#e56b6f",
  "Punk & Post-Punk": "#f07d8b",
  "Folk & Country": "#9bc25b",
  "Funk & Disco": "#e0a448",
  "Experimental & Avant-Garde": "#8e99e8",
  "Classical & Instrumental": "#78a6e8",
  "Blues & Reggae": "#4bc0b2",
  "Latin & World": "#ea9458",
  "Soundtrack & Score": "#c28fe8",
  "Other": "#968e83",
  "Unclassified": "#968e83",
};

export const CATEGORICAL_PALETTE = [
  "#34c77b",
  "#5fa8d3",
  "#e8844c",
  "#b57edc",
  "#e2b94b",
  "#f07d8b",
  "#4db6ac",
  "#8e99e8",
  "#e072a4",
  "#9bc25b",
  "#e0a448",
  "#78a6e8",
  "#4bc0b2",
  "#e56b6f",
  "#c28fe8",
  "#ea9458",
];

export function colorForGenre(genre: string, fallbackIndex = 0): string {
  if (GENRE_COLOR_MAP[genre]) return GENRE_COLOR_MAP[genre];
  let hash = 0;
  for (let i = 0; i < genre.length; i++) {
    hash = (hash * 31 + genre.charCodeAt(i)) | 0;
  }
  const idx = Math.abs(hash + fallbackIndex) % CATEGORICAL_PALETTE.length;
  return CATEGORICAL_PALETTE[idx];
}

export function colorForCommunity(communityId: number): string {
  return CATEGORICAL_PALETTE[Math.abs(communityId) % CATEGORICAL_PALETTE.length];
}

/** Shared Recharts tooltip surface style aligned with SoundWeave warm matte tokens. */
export const CHART_TOOLTIP_STYLE: React.CSSProperties = {
  background: "#1c1a17",
  border: "1px solid rgba(245, 241, 234, 0.16)",
  borderRadius: 10,
  color: "#f5f1ea",
  fontSize: 12,
  boxShadow: "0 12px 28px rgba(0, 0, 0, 0.45)",
};

/** Ensures Recharts tooltip series items stay warm ivory even on <Bar>+<Cell> charts without a bar-level fill. */
export const CHART_TOOLTIP_ITEM_STYLE: React.CSSProperties = {
  color: "#f5f1ea",
};

export const CHART_TOOLTIP_LABEL_STYLE: React.CSSProperties = {
  color: "#bab3a8",
  fontWeight: 600,
  marginBottom: 4,
};

/** Subtle warm matte hover band for Recharts BarCharts (replaces Recharts' bright #ccc default). */
export const CHART_BAR_CURSOR = {
  fill: "rgba(245, 241, 234, 0.06)",
};

export function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "").trim();
  if (clean.length !== 6) return `rgba(52, 199, 123, ${alpha})`;
  const n = parseInt(clean, 16);
  if (Number.isNaN(n)) return `rgba(52, 199, 123, ${alpha})`;
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export const CHART_AXIS_TICK = {
  fill: "#968e83",
  fontSize: 11,
};

export const CHART_GRID_STROKE = "rgba(245, 241, 234, 0.07)";

/**
 * Clamp a hex color's lightness so foreground text rendered over a dark studio
 * background (#100e0d / #161412) always clears WCAG 2.1 AA contrast (>= 4.5:1).
 */
export function ensureReadableOnDark(hex: string, bgHex = "#100e0d", minContrast = 4.6): string {
  const parse = (h: string): [number, number, number] | null => {
    const clean = h.replace("#", "").trim();
    if (clean.length !== 6) return null;
    const n = parseInt(clean, 16);
    if (Number.isNaN(n)) return null;
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  const srgb = (c: number) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  const lum = ([r, g, b]: [number, number, number]) =>
    0.2126 * srgb(r) + 0.7152 * srgb(g) + 0.0722 * srgb(b);
  const contrast = (a: [number, number, number], b: [number, number, number]) => {
    const l1 = lum(a);
    const l2 = lum(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };

  const fg = parse(hex);
  const bg = parse(bgHex);
  if (!fg || !bg) return "#bab3a8";
  if (contrast(fg, bg) >= minContrast) return hex;

  // Lift progressively toward warm ivory (#f5f1ea) until contrast passes
  const ivory: [number, number, number] = [245, 241, 234];
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2;
    const mixed: [number, number, number] = [
      Math.round(fg[0] + (ivory[0] - fg[0]) * mid),
      Math.round(fg[1] + (ivory[1] - fg[1]) * mid),
      Math.round(fg[2] + (ivory[2] - fg[2]) * mid),
    ];
    if (contrast(mixed, bg) >= minContrast) {
      hi = mid;
    } else {
      lo = mid;
    }
  }
  const out: [number, number, number] = [
    Math.round(fg[0] + (ivory[0] - fg[0]) * hi),
    Math.round(fg[1] + (ivory[1] - fg[1]) * hi),
    Math.round(fg[2] + (ivory[2] - fg[2]) * hi),
  ];
  return `#${out.map((c) => c.toString(16).padStart(2, "0")).join("")}`;
}
