// Cloudflare Pages Function: ephemeral 30-second Audio Preview lookup (ADR-0003 compliant).
// Fetches signed Deezer MP3 previews on demand with short edge caching.

interface PagesContext {
  request: Request;
}

interface DeezerTrackRow {
  title?: string;
  preview?: string;
  duration?: number;
  explicit_lyrics?: boolean;
  link?: string;
  artist?: { name?: string };
  album?: { title?: string; cover_medium?: string; cover_big?: string };
}

const DEEZER_API = "https://api.deezer.com";

const GENRE_SAMPLE_ARTISTS: Record<string, string> = {
  "indie & alternative": "Radiohead",
  electronic: "Daft Punk",
  "hip-hop & rap": "Kendrick Lamar",
  jazz: "Miles Davis",
  "r&b & soul": "Frank Ocean",
  "punk & post-punk": "Talking Heads",
  rock: "Fleetwood Mac",
  "folk & country": "Bon Iver",
  "funk & disco": "Khruangbin",
  pop: "Gorillaz",
  "experimental & avant-garde": "Bjork",
};

function norm(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

async function searchDeezerTracks(query: string): Promise<DeezerTrackRow[]> {
  try {
    const resp = await fetch(
      `${DEEZER_API}/search/track?q=${encodeURIComponent(query)}&limit=8`,
      { headers: { Accept: "application/json", "User-Agent": "SoundWeave-Demo/1.0" } }
    );
    if (!resp.ok) return [];
    const data = (await resp.json()) as { data?: DeezerTrackRow[] };
    return (data.data || []).filter((t) => Boolean(t.preview));
  } catch {
    return [];
  }
}

export const onRequestGet = async (context: PagesContext): Promise<Response> => {
  const url = new URL(context.request.url);
  const entityType = (url.searchParams.get("entity_type") || "artist").toLowerCase();
  const key = (url.searchParams.get("key") || "").trim();
  const title = (url.searchParams.get("title") || "").trim();
  const subtitle = (url.searchParams.get("subtitle") || "").trim();

  if (!title) {
    return Response.json({ error: "Missing title" }, { status: 400 });
  }

  let query = title;
  if (entityType === "track" && subtitle) {
    query = `${subtitle} ${title}`;
  } else if (entityType === "genre") {
    query = GENRE_SAMPLE_ARTISTS[norm(title)] || title;
  }

  const tracks = await searchDeezerTracks(query);
  let chosen: DeezerTrackRow | undefined;
  if (entityType === "track") {
    chosen =
      tracks.find(
        (t) =>
          norm(t.title || "") === norm(title) &&
          (!subtitle || norm(t.artist?.name || "").includes(norm(subtitle)))
      ) || tracks[0];
  } else {
    chosen = tracks.find((t) => norm(t.artist?.name || "") === norm(query)) || tracks[0];
  }

  const payload = {
    entity_type: entityType,
    entity_key: key || norm(title),
    preview_url: chosen?.preview || null,
    track_title: chosen?.title || null,
    artist_name: chosen?.artist?.name || (entityType === "artist" ? title : subtitle || null),
    album_name: chosen?.album?.title || null,
    album_image_url: chosen?.album?.cover_big || chosen?.album?.cover_medium || null,
    duration_sec: chosen?.duration ?? null,
    explicit: Boolean(chosen?.explicit_lyrics),
    spotify_url: null,
    deezer_url: chosen?.link || null,
    source: chosen?.preview ? "deezer" : null,
    cached: false,
  };

  return Response.json(payload, {
    headers: {
      "Cache-Control": "public, max-age=600",
    },
  });
};
