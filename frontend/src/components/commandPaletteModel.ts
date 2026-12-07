export type PaletteEntityType = "artist" | "track" | "album" | "genre";
export type PaletteCategoryFilter = "all" | PaletteEntityType;

export interface LiveEntityFallback {
  title: string;
  subtitle: string;
  imageUrl: string | null;
  spotifyUrl: string | null;
  primaryGenre?: string;
  broadGenres?: string[];
  rawGenres?: string[];
}

export interface SearchEntityHit {
  type: PaletteEntityType;
  key: string;
  name: string;
  subtitle: string;
  plays: number;
  hours: number;
  image_url: string | null;
  liveOnly?: boolean;
  fromLive?: boolean;
  liveFallback?: LiveEntityFallback;
}

export interface EntitySearchBuckets {
  artists: SearchEntityHit[];
  tracks: SearchEntityHit[];
  albums: SearchEntityHit[];
  genres: SearchEntityHit[];
}

export interface EntitySearchResponse extends EntitySearchBuckets {
  query: string;
}

export interface LiveOverviewSnapshotLike {
  top_artists?: {
    id?: string;
    name: string;
    primary_genre?: string;
    broad_genres?: string[];
    raw_genres?: string[];
    image_url?: string | null;
    spotify_url?: string | null;
    entity_key?: string | null;
    in_static_dataset?: boolean;
    static_plays?: number;
  }[];
  top_tracks?: {
    id?: string;
    name: string;
    subtitle?: string;
    artist_name?: string;
    album_name?: string | null;
    image_url?: string | null;
    spotify_url?: string | null;
    entity_key?: string | null;
    in_static_dataset?: boolean;
    static_plays?: number;
  }[];
  top_albums?: {
    name: string;
    subtitle?: string;
    artist_name?: string;
    image_url?: string | null;
    spotify_url?: string | null;
    entity_key?: string | null;
    in_static_dataset?: boolean;
    static_plays?: number;
  }[];
  recently_played?: {
    played_at?: string;
    track_id?: string;
    track_name: string;
    artist_name: string;
    album_name?: string | null;
    image_url?: string | null;
    album_image_url?: string | null;
    spotify_url?: string | null;
    track_url?: string | null;
    entity_key?: string | null;
  }[];
  broad_genres?: {
    genre: string;
    count?: number;
    score?: number;
    share?: number;
  }[];
}

export interface PaletteViewDef {
  id: string;
  label: string;
  group: string;
  keywords?: string[];
  active?: boolean;
}

export interface PaletteActionDef {
  id: string;
  label: string;
  subtitle: string;
  keywords?: string[];
  badge?: string;
  disabled?: boolean;
}

export type PaletteItem =
  | {
      kind: "view";
      id: string;
      tabId: string;
      label: string;
      subtitle: string;
      active?: boolean;
    }
  | {
      kind: "action";
      id: string;
      actionId: string;
      label: string;
      subtitle: string;
      badge?: string;
    }
  | {
      kind: "entity";
      id: string;
      label: string;
      subtitle: string;
      entity: SearchEntityHit;
    };

export interface PaletteSection {
  id: "views" | "actions" | "artists" | "tracks" | "albums" | "genres";
  title: string;
  items: PaletteItem[];
}

export const EMPTY_SEARCH_BUCKETS: EntitySearchBuckets = {
  artists: [],
  tracks: [],
  albums: [],
  genres: [],
};

function normalizeText(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function matchScore(query: string, label: string, extraText: string[] = []): number {
  const q = normalizeText(query);
  if (!q) return 1;
  const normLabel = normalizeText(label);
  if (normLabel === q) return 0;
  if (normLabel.startsWith(q)) return 1;
  if (normLabel.includes(q)) return 2;
  for (const extra of extraText) {
    const normExtra = normalizeText(extra);
    if (!normExtra) continue;
    if (normExtra.startsWith(q)) return 3;
    if (normExtra.includes(q)) return 4;
  }
  return -1;
}

export function filterLiveEntities(
  live: LiveOverviewSnapshotLike | null | undefined,
  query: string,
  limit = 6
): EntitySearchBuckets {
  const q = normalizeText(query);
  if (!live || !q) return { ...EMPTY_SEARCH_BUCKETS };

  const artists: SearchEntityHit[] = [];
  const seenArtists = new Set<string>();
  for (const a of live.top_artists || []) {
    const score = matchScore(q, a.name, [a.primary_genre || ""]);
    if (score < 0) continue;
    const dedup = normalizeText(a.entity_key || a.name);
    if (seenArtists.has(dedup)) continue;
    seenArtists.add(dedup);
    const liveOnly = a.in_static_dataset === false || !a.entity_key;
    artists.push({
      type: "artist",
      key: a.entity_key || normalizeText(a.name),
      name: a.name,
      subtitle: a.primary_genre || "Artist",
      plays: a.static_plays ?? 0,
      hours: 0,
      image_url: a.image_url ?? null,
      liveOnly,
      fromLive: true,
      liveFallback: {
        title: a.name,
        subtitle: a.primary_genre || "Live Spotify Artist",
        imageUrl: a.image_url ?? null,
        spotifyUrl: a.spotify_url ?? null,
        primaryGenre: a.primary_genre,
        broadGenres: a.broad_genres,
        rawGenres: a.raw_genres,
      },
    });
  }

  const tracks: SearchEntityHit[] = [];
  const seenTracks = new Set<string>();
  const pushTrack = (t: {
    name: string;
    artistName: string;
    albumName: string;
    imageUrl: string | null;
    spotifyUrl: string | null;
    entityKey: string | null;
    inStaticDataset?: boolean;
    staticPlays?: number;
  }) => {
    const score = matchScore(q, t.name);
    if (score < 0) return;
    const fallbackKey = `${normalizeText(t.artistName)}:::${normalizeText(t.name)}`;
    const dedup = normalizeText(t.entityKey || fallbackKey);
    if (seenTracks.has(dedup)) return;
    seenTracks.add(dedup);
    const liveOnly = t.inStaticDataset === false || !t.entityKey;
    tracks.push({
      type: "track",
      key: t.entityKey || fallbackKey,
      name: t.name,
      subtitle: t.artistName,
      plays: t.staticPlays ?? 0,
      hours: 0,
      image_url: t.imageUrl,
      liveOnly,
      fromLive: true,
      liveFallback: {
        title: t.name,
        subtitle: [t.artistName, t.albumName].filter(Boolean).join(" · "),
        imageUrl: t.imageUrl,
        spotifyUrl: t.spotifyUrl,
      },
    });
  };
  for (const t of live.top_tracks || []) {
    pushTrack({
      name: t.name,
      artistName: t.artist_name ?? t.subtitle ?? "",
      albumName: t.album_name ?? "",
      imageUrl: t.image_url ?? null,
      spotifyUrl: t.spotify_url ?? null,
      entityKey: t.entity_key ?? null,
      inStaticDataset: t.in_static_dataset,
      staticPlays: t.static_plays,
    });
  }
  for (const r of live.recently_played || []) {
    pushTrack({
      name: r.track_name,
      artistName: r.artist_name,
      albumName: r.album_name ?? "",
      imageUrl: r.image_url ?? r.album_image_url ?? null,
      spotifyUrl: r.spotify_url ?? r.track_url ?? null,
      entityKey: r.entity_key ?? null,
    });
  }

  const albums: SearchEntityHit[] = [];
  const seenAlbums = new Set<string>();
  for (const al of live.top_albums || []) {
    const score = matchScore(q, al.name);
    if (score < 0) continue;
    const artistName = al.artist_name ?? al.subtitle ?? "";
    const fallbackKey = `${normalizeText(artistName)}:::${normalizeText(al.name)}`;
    const dedup = normalizeText(al.entity_key || fallbackKey);
    if (seenAlbums.has(dedup)) continue;
    seenAlbums.add(dedup);
    const liveOnly = al.in_static_dataset === false || !al.entity_key;
    albums.push({
      type: "album",
      key: al.entity_key || fallbackKey,
      name: al.name,
      subtitle: artistName,
      plays: al.static_plays ?? 0,
      hours: 0,
      image_url: al.image_url ?? null,
      liveOnly,
      fromLive: true,
      liveFallback: {
        title: al.name,
        subtitle: artistName,
        imageUrl: al.image_url ?? null,
        spotifyUrl: al.spotify_url ?? null,
      },
    });
  }

  const genres: SearchEntityHit[] = [];
  const seenGenres = new Set<string>();
  for (const g of live.broad_genres || []) {
    const score = matchScore(q, g.genre);
    if (score < 0) continue;
    const dedup = normalizeText(g.genre);
    if (seenGenres.has(dedup)) continue;
    seenGenres.add(dedup);
    genres.push({
      type: "genre",
      key: g.genre,
      name: g.genre,
      subtitle: "Broad Genre",
      plays: 0,
      hours: 0,
      image_url: null,
      liveOnly: false,
      fromLive: true,
    });
  }

  const rankSort = (a: SearchEntityHit, b: SearchEntityHit) =>
    matchScore(q, a.name) - matchScore(q, b.name) || a.name.localeCompare(b.name);

  artists.sort(rankSort);
  tracks.sort(rankSort);
  albums.sort(rankSort);
  genres.sort(rankSort);

  return {
    artists: artists.slice(0, limit),
    tracks: tracks.slice(0, limit),
    albums: albums.slice(0, limit),
    genres: genres.slice(0, limit),
  };
}

function mergeBucket(
  liveItems: SearchEntityHit[],
  exportItems: SearchEntityHit[],
  limit: number
): SearchEntityHit[] {
  const exportByKey = new Map<string, SearchEntityHit>();
  for (const item of exportItems) {
    exportByKey.set(normalizeText(item.key), item);
  }

  const out: SearchEntityHit[] = [];
  const seenKeys = new Set<string>();

  for (const liveItem of liveItems) {
    const normKey = normalizeText(liveItem.key);
    const matchingExport = exportByKey.get(normKey);
    seenKeys.add(normKey);
    if (matchingExport) {
      out.push({
        ...matchingExport,
        image_url: liveItem.image_url || matchingExport.image_url,
        liveOnly: false,
        fromLive: true,
        liveFallback: liveItem.liveFallback,
      });
    } else {
      out.push(liveItem);
    }
    if (out.length >= limit) return out;
  }

  for (const expItem of exportItems) {
    const normKey = normalizeText(expItem.key);
    if (seenKeys.has(normKey)) continue;
    seenKeys.add(normKey);
    out.push(expItem);
    if (out.length >= limit) break;
  }

  return out;
}

export function mergeEntitySearchResults(
  liveBuckets: EntitySearchBuckets,
  exportRes: EntitySearchResponse | null | undefined,
  limit = 6
): EntitySearchBuckets {
  const exp = exportRes || EMPTY_SEARCH_BUCKETS;
  return {
    artists: mergeBucket(liveBuckets.artists, exp.artists, limit),
    tracks: mergeBucket(liveBuckets.tracks, exp.tracks, limit),
    albums: mergeBucket(liveBuckets.albums, exp.albums, limit),
    genres: mergeBucket(liveBuckets.genres, exp.genres, limit),
  };
}

export function buildPaletteSections(args: {
  query: string;
  category: PaletteCategoryFilter;
  views: PaletteViewDef[];
  actions: PaletteActionDef[];
  entities: EntitySearchBuckets;
}): PaletteSection[] {
  const { query, category, views, actions, entities } = args;
  const q = normalizeText(query);
  const sections: PaletteSection[] = [];

  if (category === "all") {
    const matchedViews = views
      .map((v) => ({
        v,
        score: q ? matchScore(q, v.label, [v.group, ...(v.keywords || [])]) : 0,
      }))
      .filter((x) => x.score >= 0)
      .sort((a, b) => a.score - b.score);

    if (matchedViews.length > 0) {
      sections.push({
        id: "views",
        title: "Views",
        items: matchedViews.map(({ v }) => ({
          kind: "view",
          id: `view:${v.id}`,
          tabId: v.id,
          label: v.label,
          subtitle: v.group,
          active: v.active,
        })),
      });
    }

    const matchedActions = actions
      .filter((a) => !a.disabled)
      .map((a) => ({
        a,
        score: q ? matchScore(q, a.label, [a.subtitle, ...(a.keywords || [])]) : 0,
      }))
      .filter((x) => x.score >= 0)
      .sort((a, b) => a.score - b.score);

    if (matchedActions.length > 0) {
      sections.push({
        id: "actions",
        title: "Actions",
        items: matchedActions.map(({ a }) => ({
          kind: "action",
          id: `action:${a.id}`,
          actionId: a.id,
          label: a.label,
          subtitle: a.subtitle,
          badge: a.badge,
        })),
      });
    }
  }

  const pushEntitySection = (
    id: "artists" | "tracks" | "albums" | "genres",
    title: string,
    entityType: PaletteEntityType,
    hits: SearchEntityHit[]
  ) => {
    if (category !== "all" && category !== entityType) return;
    if (!hits.length) return;
    sections.push({
      id,
      title,
      items: hits.map((hit) => ({
        kind: "entity",
        id: `entity:${hit.type}:${hit.key}:${hit.liveOnly ? "live" : "exp"}`,
        label: hit.name,
        subtitle: hit.subtitle,
        entity: hit,
      })),
    });
  };

  pushEntitySection("artists", "Artists", "artist", entities.artists);
  pushEntitySection("tracks", "Tracks", "track", entities.tracks);
  pushEntitySection("albums", "Albums", "album", entities.albums);
  pushEntitySection("genres", "Genres", "genre", entities.genres);

  return sections;
}
