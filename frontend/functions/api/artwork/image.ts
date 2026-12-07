// Cloudflare Pages Function: ephemeral artwork redirect proxy (ADR-0003 compliant).
// Resolves artist portraits and album/track covers via Deezer's public API with an
// automatic iTunes Search API fallback when Deezer misses or rate-limits.

interface PagesContext {
  request: Request;
}

interface DeezerArtist {
  name?: string;
  picture_big?: string;
  picture_medium?: string;
  picture?: string;
}

interface DeezerAlbum {
  title?: string;
  cover_big?: string;
  cover_medium?: string;
  cover?: string;
  artist?: { name?: string };
}

interface DeezerTrack {
  title?: string;
  album?: DeezerAlbum;
  artist?: DeezerArtist;
}

interface ItunesResult {
  artistName?: string;
  collectionName?: string;
  trackName?: string;
  artworkUrl100?: string;
  artworkUrl60?: string;
}

const DEEZER_API = "https://api.deezer.com";
const ITUNES_API = "https://itunes.apple.com/search";

function norm(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function cleanQuery(value: string): string {
  return value
    .replace(/[/:()[\]"]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function upgradeItunesArt(url?: string): string | null {
  if (!url) return null;
  return url.replace(/\/\d+x\d+bb\.(jpg|png|webp)$/i, "/600x600bb.jpg");
}

async function fetchJson<T>(url: string): Promise<T | null> {
  try {
    const resp = await fetch(url, {
      headers: { Accept: "application/json", "User-Agent": "SoundWeave-Demo/1.0" },
    });
    if (!resp.ok) return null;
    return (await resp.json()) as T;
  } catch {
    return null;
  }
}

async function lookupItunesArtwork(
  entityType: string,
  name: string,
  artist: string
): Promise<string | null> {
  const term = cleanQuery(entityType === "artist" ? name : artist ? `${artist} ${name}` : name);
  const entity = entityType === "album" ? "album" : "song";
  const data = await fetchJson<{ results?: ItunesResult[] }>(
    `${ITUNES_API}?term=${encodeURIComponent(term)}&media=music&entity=${entity}&limit=6`
  );
  const rows = data?.results || [];
  if (rows.length === 0) return null;

  const targetName = norm(name);
  const targetArtist = norm(artist);
  let match: ItunesResult | undefined;
  if (entityType === "artist") {
    match = rows.find((r) => norm(r.artistName || "") === targetName) || rows[0];
  } else if (entityType === "album") {
    match =
      rows.find(
        (r) =>
          norm(r.collectionName || "").includes(targetName) &&
          (!targetArtist || norm(r.artistName || "").includes(targetArtist))
      ) || rows[0];
  } else {
    match =
      rows.find(
        (r) =>
          norm(r.trackName || "").includes(targetName) &&
          (!targetArtist || norm(r.artistName || "").includes(targetArtist))
      ) || rows[0];
  }
  return upgradeItunesArt(match?.artworkUrl100 || match?.artworkUrl60);
}

export const onRequestGet = async (context: PagesContext): Promise<Response> => {
  const url = new URL(context.request.url);
  const entityType = (url.searchParams.get("type") || "artist").toLowerCase();
  const name = (url.searchParams.get("name") || "").trim();
  const artist = (url.searchParams.get("artist") || "").trim();

  if (!name) {
    return new Response("Missing name parameter", { status: 400 });
  }

  let targetImage: string | null = null;
  const cleanedName = cleanQuery(name);
  const cleanedArtist = cleanQuery(artist);

  if (entityType === "artist") {
    const data = await fetchJson<{ data?: DeezerArtist[] }>(
      `${DEEZER_API}/search/artist?q=${encodeURIComponent(cleanedName)}&limit=5`
    );
    const rows = data?.data || [];
    const exact = rows.find((r) => norm(r.name || "") === norm(name)) || rows[0];
    targetImage = exact?.picture_big || exact?.picture_medium || exact?.picture || null;
  } else if (entityType === "album") {
    const q = cleanedArtist ? `${cleanedArtist} ${cleanedName}` : cleanedName;
    const data = await fetchJson<{ data?: DeezerAlbum[] }>(
      `${DEEZER_API}/search/album?q=${encodeURIComponent(q)}&limit=6`
    );
    const rows = data?.data || [];
    const match =
      rows.find(
        (r) =>
          norm(r.title || "") === norm(name) &&
          (!artist || norm(r.artist?.name || "").includes(norm(artist)))
      ) || rows[0];
    targetImage = match?.cover_big || match?.cover_medium || match?.cover || null;
  } else {
    const q = cleanedArtist ? `${cleanedArtist} ${cleanedName}` : cleanedName;
    const data = await fetchJson<{ data?: DeezerTrack[] }>(
      `${DEEZER_API}/search/track?q=${encodeURIComponent(q)}&limit=6`
    );
    const rows = data?.data || [];
    const match =
      rows.find(
        (r) =>
          norm(r.title || "") === norm(name) &&
          (!artist || norm(r.artist?.name || "").includes(norm(artist)))
      ) || rows[0];
    targetImage =
      match?.album?.cover_big ||
      match?.album?.cover_medium ||
      match?.artist?.picture_big ||
      null;
  }

  if (!targetImage) {
    targetImage = await lookupItunesArtwork(entityType, name, artist);
  }

  if (!targetImage && artist && entityType !== "artist") {
    targetImage = await lookupItunesArtwork("artist", artist, "");
  }

  if (!targetImage) {
    return new Response(null, {
      status: 404,
      headers: { "Cache-Control": "public, max-age=300" },
    });
  }

  return new Response(null, {
    status: 302,
    headers: {
      Location: targetImage,
      "Cache-Control": "public, max-age=21600",
    },
  });
};
