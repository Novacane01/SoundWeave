// Cloudflare Pages Function: ephemeral artwork redirect proxy (ADR-0003 compliant).
// Resolves artist portraits and album/track covers via Deezer's public API on demand
// without persisting proprietary URLs into the repository.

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

const DEEZER_API = "https://api.deezer.com";

function norm(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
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

export const onRequestGet = async (context: PagesContext): Promise<Response> => {
  const url = new URL(context.request.url);
  const entityType = (url.searchParams.get("type") || "artist").toLowerCase();
  const name = (url.searchParams.get("name") || "").trim();
  const artist = (url.searchParams.get("artist") || "").trim();

  if (!name) {
    return new Response("Missing name parameter", { status: 400 });
  }

  let targetImage: string | null = null;

  if (entityType === "artist") {
    const data = await fetchJson<{ data?: DeezerArtist[] }>(
      `${DEEZER_API}/search/artist?q=${encodeURIComponent(name)}&limit=5`
    );
    const rows = data?.data || [];
    const exact = rows.find((r) => norm(r.name || "") === norm(name)) || rows[0];
    targetImage = exact?.picture_big || exact?.picture_medium || exact?.picture || null;
  } else if (entityType === "album") {
    const q = artist ? `${artist} ${name}` : name;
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
    const q = artist ? `${artist} ${name}` : name;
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
