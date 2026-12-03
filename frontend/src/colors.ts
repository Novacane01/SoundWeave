export const GENRE_COLOR_MAP: Record<string, string> = {
  "Indie & Alternative": "#1ed760",
  "Rock": "#f97316",
  "Pop": "#ec4899",
  "Hip-Hop & Rap": "#facc15",
  "Electronic": "#38bdf8",
  "R&B & Soul": "#a855f7",
  "Jazz": "#14b8a6",
  "Metal": "#ef4444",
  "Punk & Post-Punk": "#fb7185",
  "Folk & Country": "#84cc16",
  "Funk & Disco": "#f59e0b",
  "Experimental & Avant-Garde": "#818cf8",
  "Classical & Instrumental": "#60a5fa",
  "Blues & Reggae": "#2dd4bf",
  "Latin & World": "#fb923c",
  "Soundtrack & Score": "#c084fc",
  "Other": "#64748b",
  "Unclassified": "#475569",
};

export const CATEGORICAL_PALETTE = [
  "#1ed760",
  "#38bdf8",
  "#f97316",
  "#a855f7",
  "#facc15",
  "#fb7185",
  "#14b8a6",
  "#818cf8",
  "#ec4899",
  "#84cc16",
  "#f59e0b",
  "#60a5fa",
  "#2dd4bf",
  "#ef4444",
  "#c084fc",
  "#fb923c",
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
