// Cloudflare Pages Function: ephemeral Wikipedia encyclopedic summary for Demo Mode Entity Drawer.

interface PagesContext {
  request: Request;
}

interface WikiSummary {
  title?: string;
  extract?: string;
  description?: string;
  content_urls?: { desktop?: { page?: string } };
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

  let wiki: WikiSummary | null = null;
  const searchQuery =
    entityType === "artist"
      ? `${title} musician`
      : entityType === "album"
        ? `${title} ${subtitle} album`
        : entityType === "genre"
          ? `${title} music genre`
          : `${title} ${subtitle} song`;

  try {
    const searchResp = await fetch(
      `https://en.wikipedia.org/w/api.php?action=opensearch&search=${encodeURIComponent(searchQuery)}&limit=1&namespace=0&format=json`,
      { headers: { "User-Agent": "SoundWeave-Demo/1.0" } }
    );
    if (searchResp.ok) {
      const searchJson = (await searchResp.json()) as [string, string[]];
      const pageTitle = searchJson?.[1]?.[0];
      if (pageTitle) {
        const sumResp = await fetch(
          `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(pageTitle)}`,
          { headers: { Accept: "application/json", "User-Agent": "SoundWeave-Demo/1.0" } }
        );
        if (sumResp.ok) {
          wiki = (await sumResp.json()) as WikiSummary;
        }
      }
    }
  } catch {
    wiki = null;
  }

  const payload = {
    entity_type: entityType,
    entity_key: key || title.toLowerCase(),
    title,
    summary: wiki?.extract || null,
    short_description: wiki?.description || null,
    origin: null,
    active_years: null,
    artist_type: null,
    similar_artists: [],
    listeners: null,
    sources: wiki?.extract ? ["Wikipedia"] : [],
    links: {
      wikipedia: wiki?.content_urls?.desktop?.page || null,
      spotify: null,
      musicbrainz: null,
      lastfm: null,
    },
    cached: false,
    offline_fallback: !wiki,
    fetched_at: new Date().toISOString(),
  };

  return Response.json(payload, {
    headers: { "Cache-Control": "public, max-age=86400" },
  });
};
