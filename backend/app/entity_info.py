import json
import re
import time
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import quote

import httpx

from .db import db_session, resolve_artists
from .enrichment import get_raw_settings

ENTITY_INFO_TTL_SECONDS = 30 * 86400  # 30 days
EMPTY_RESULT_TTL_SECONDS = 3 * 86400  # 3 days for unresolvable names when online

USER_AGENT = "SoundWeave/1.0 (local personal music analytics; https://github.com/soundweave)"

MUSIC_RELEVANCE_TERMS = (
    "music",
    "singer",
    "band",
    "musician",
    "rapper",
    "composer",
    "producer",
    "songwriter",
    "dj",
    "vocalist",
    "guitarist",
    "pianist",
    "drummer",
    "album",
    "record",
    "song",
    "single",
    "genre",
    "subgenre",
    "hip hop",
    "rock",
    "pop",
    "jazz",
    "electronic",
    "metal",
    "folk",
    "classical",
    "orchestra",
    "duo",
    "trio",
    "quartet",
    "ensemble",
    "soundtrack",
    "discography",
)


def _now_epoch() -> int:
    return int(time.time())


def _clean_html(text: str) -> str:
    # Strip Last.fm anchor suffixes and any HTML tags
    cleaned = re.sub(r"<a\s+[^>]*>.*?</a>", "", text, flags=re.IGNORECASE | re.DOTALL)
    cleaned = re.sub(r"<[^>]+>", "", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned


def _trim_summary(text: str, max_chars: int = 440) -> str:
    text = re.sub(r"\s+", " ", (text or "")).strip()
    if len(text) <= max_chars:
        return text
    # Try to cut cleanly on a sentence boundary
    cut = text[:max_chars]
    last_period = max(cut.rfind(". "), cut.rfind("! "), cut.rfind("? "))
    if last_period >= int(max_chars * 0.55):
        return cut[: last_period + 1].strip()
    return cut.rstrip(" ,;:") + "…"


def _looks_musical(text: str) -> bool:
    low = (text or "").lower()
    return any(term in low for term in MUSIC_RELEVANCE_TERMS)


def _fetch_wikipedia_summary(
    client: httpx.Client,
    entity_type: str,
    title: str,
    subtitle: str = "",
) -> Tuple[Optional[Dict[str, Any]], bool]:
    """Return (result_dict_or_None, network_ok)."""
    title_clean = title.strip()
    if not title_clean:
        return None, True

    def _get_page(page_title: str) -> Tuple[Optional[Dict[str, Any]], bool]:
        try:
            url = f"https://en.wikipedia.org/api/rest_v1/page/summary/{quote(page_title.replace(' ', '_'), safe='')}"
            resp = client.get(url)
            if resp.status_code == 200:
                data = resp.json()
                if data.get("type") == "disambiguation":
                    return None, True
                extract = (data.get("extract") or "").strip()
                desc = (data.get("description") or "").strip()
                if extract and _looks_musical(f"{desc} {extract}"):
                    page_url = ((data.get("content_urls") or {}).get("desktop") or {}).get("page")
                    return {
                        "summary": _trim_summary(extract),
                        "short_description": desc or None,
                        "wikipedia_url": page_url,
                        "page_title": data.get("title") or page_title,
                    }, True
                return None, True
            if resp.status_code == 404:
                return None, True
            return None, True
        except Exception:
            return None, False

    # 1. Try direct title first for artists & genres (fast path)
    if entity_type in ("artist", "genre"):
        direct, ok = _get_page(title_clean)
        if not ok:
            return None, False
        if direct:
            return direct, True

    # 1b. For genres/subgenres, try explicit music disambiguation titles before broad search
    # (e.g. "house" -> "House music", "trap" -> "Trap music", "grime" -> "Grime (music genre)")
    if entity_type == "genre":
        for variant in (f"{title_clean} music", f"{title_clean} (music)", f"{title_clean} (music genre)"):
            cand, ok = _get_page(variant)
            if not ok:
                return None, False
            if cand:
                return cand, True

    # 2. Targeted MediaWiki search fallback
    if entity_type == "genre":
        query = f'"{title_clean}" (subgenre OR "music genre")'
    elif entity_type == "track":
        query = f'"{title_clean}" "{subtitle}" song' if subtitle else f'"{title_clean}" song'
    elif entity_type == "album":
        query = f'"{title_clean}" "{subtitle}" album' if subtitle else f'"{title_clean}" album'
    else:
        query = f'"{title_clean}" musician OR band OR singer'

    try:
        search_resp = client.get(
            "https://en.wikipedia.org/w/api.php",
            params={
                "action": "query",
                "list": "search",
                "srsearch": query,
                "format": "json",
                "srlimit": 3,
            },
        )
        if search_resp.status_code != 200:
            return None, True
        hits = ((search_resp.json().get("query") or {}).get("search")) or []
        for hit in hits:
            candidate_title = hit.get("title")
            if not candidate_title:
                continue
            found, ok = _get_page(candidate_title)
            if not ok:
                return None, False
            if found:
                return found, True
        return None, True
    except Exception:
        return None, False


def _fetch_musicbrainz_artist(
    client: httpx.Client,
    artist_name: str,
) -> Tuple[Optional[Dict[str, Any]], bool]:
    """Return (metadata_dict_or_None, network_ok)."""
    if not artist_name.strip():
        return None, True
    try:
        resp = client.get(
            "https://musicbrainz.org/ws/2/artist/",
            params={
                "query": f'artist:"{artist_name.strip()}"',
                "fmt": "json",
                "limit": 3,
            },
        )
        if resp.status_code != 200:
            return None, True
        artists = resp.json().get("artists") or []
        if not artists:
            return None, True

        target_low = artist_name.strip().lower()
        chosen = None
        for cand in artists:
            if (cand.get("name") or "").strip().lower() == target_low:
                chosen = cand
                break
        if not chosen and int(artists[0].get("score", 0)) >= 90:
            chosen = artists[0]
        if not chosen:
            return None, True

        area = ((chosen.get("begin-area") or {}).get("name")) or ((chosen.get("area") or {}).get("name"))
        country = chosen.get("country")
        origin_parts = [p for p in (area, country) if p and p != area]
        origin = ", ".join([area] + origin_parts) if area else (country or None)

        life = chosen.get("life-span") or {}
        begin = (life.get("begin") or "")[:4]
        end = (life.get("end") or "")[:4]
        ended = bool(life.get("ended"))
        active_years = None
        if begin:
            if ended and end:
                active_years = f"{begin}–{end}"
            elif ended:
                active_years = f"{begin}–ended"
            else:
                active_years = f"{begin}–present"

        mbid = chosen.get("id")
        return {
            "artist_type": chosen.get("type"),
            "origin": origin,
            "active_years": active_years,
            "disambiguation": chosen.get("disambiguation") or None,
            "musicbrainz_url": f"https://musicbrainz.org/artist/{mbid}" if mbid else None,
        }, True
    except Exception:
        return None, False


def _fetch_lastfm_info(
    client: httpx.Client,
    entity_type: str,
    title: str,
    api_key: str,
) -> Tuple[Optional[Dict[str, Any]], bool]:
    if not api_key or entity_type not in ("artist", "genre"):
        return None, True
    try:
        if entity_type == "artist":
            resp = client.get(
                "https://ws.audioscrobbler.com/2.0/",
                params={
                    "method": "artist.getInfo",
                    "artist": title.strip(),
                    "api_key": api_key,
                    "format": "json",
                    "autocorrect": 1,
                },
            )
            if resp.status_code != 200:
                return None, True
            art = resp.json().get("artist") or {}
            bio_raw = ((art.get("bio") or {}).get("summary")) or ""
            bio = _trim_summary(_clean_html(bio_raw))
            similar_raw = ((art.get("similar") or {}).get("artist")) or []
            similar = [s.get("name") for s in similar_raw[:6] if isinstance(s, dict) and s.get("name")]
            stats = art.get("stats") or {}
            listeners = int(stats["listeners"]) if str(stats.get("listeners", "")).isdigit() else None
            return {
                "summary": bio or None,
                "similar_artists": similar,
                "listeners": listeners,
                "lastfm_url": art.get("url") or None,
            }, True
        else:
            resp = client.get(
                "https://ws.audioscrobbler.com/2.0/",
                params={
                    "method": "tag.getInfo",
                    "tag": title.strip(),
                    "api_key": api_key,
                    "format": "json",
                },
            )
            if resp.status_code != 200:
                return None, True
            tag = resp.json().get("tag") or {}
            wiki_raw = ((tag.get("wiki") or {}).get("summary")) or ""
            wiki = _trim_summary(_clean_html(wiki_raw))
            return {
                "summary": wiki or None,
                "similar_artists": [],
                "listeners": int(tag["reach"]) if str(tag.get("reach", "")).isdigit() else None,
                "lastfm_url": f"https://www.last.fm/tag/{quote(title.strip())}",
            }, True
    except Exception:
        return None, False


def _lookup_spotify_url(entity_type: str, entity_key: str, title: str, subtitle: str) -> str:
    if entity_type == "track" and entity_key:
        try:
            with db_session() as conn:
                row = conn.execute(
                    "SELECT track_id FROM streams WHERE track_key = ? AND track_id IS NOT NULL LIMIT 1",
                    (entity_key,),
                ).fetchone()
                if row and row["track_id"]:
                    return f"https://open.spotify.com/track/{row['track_id']}"
        except Exception:
            pass
    q = f"{title} {subtitle}".strip() if entity_type in ("track", "album") and subtitle else title
    return f"https://open.spotify.com/search/{quote(q)}"


def _lookup_local_mb_artist_bio(entity_key: str) -> Optional[Dict[str, Any]]:
    """Hydrate MusicBrainz bio fields instantaneously from Open Catalog or Runtime Cache."""
    if not entity_key:
        return None
    try:
        with db_session() as conn:
            resolved = resolve_artists(conn, [entity_key])
        meta = resolved.get(entity_key)
        if not meta:
            return None
        mbid = meta.get("mbid")
        if not any(meta.get(f) for f in ("mbid", "origin", "active_years", "artist_type", "disambiguation")):
            return None
        return {
            "artist_type": meta.get("artist_type"),
            "origin": meta.get("origin"),
            "active_years": meta.get("active_years"),
            "disambiguation": meta.get("disambiguation"),
            "musicbrainz_url": f"https://musicbrainz.org/artist/{mbid}" if mbid else None,
            "from_open_catalog": bool(meta.get("in_open_catalog")),
        }
    except Exception:
        return None


def get_entity_external_info(
    entity_type: str,
    entity_key: str,
    title: str,
    subtitle: str = "",
    refresh: bool = False,
) -> Dict[str, Any]:
    """Fetch & SQLite-cache encyclopedic metadata with 30-day TTL and silent offline fallback."""
    etype = entity_type if entity_type in ("artist", "track", "album", "genre") else "artist"
    norm_key = (entity_key or title).strip().lower()
    cache_key = f"{etype}::{norm_key}"
    now_ts = _now_epoch()

    # 1. Check SQLite cache (verify cached title matches requested title so mismatched keys self-heal)
    if not refresh:
        with db_session() as conn:
            row = conn.execute(
                "SELECT title, payload_json, fetched_at FROM entity_external_info WHERE cache_key = ?",
                (cache_key,),
            ).fetchone()
            if row:
                try:
                    cached_title = (row["title"] or "").strip().lower()
                    req_title = (title or "").strip().lower()
                    if not req_title or cached_title == req_title:
                        cached_payload = json.loads(row["payload_json"])
                        age = now_ts - int(row["fetched_at"])
                        ttl = ENTITY_INFO_TTL_SECONDS if cached_payload.get("summary") or cached_payload.get("origin") else EMPTY_RESULT_TTL_SECONDS
                        if age <= ttl:
                            cached_payload["cached"] = True
                            return cached_payload
                except Exception:
                    pass

    # 2. Lazily query free zero-key APIs (Wikipedia + MusicBrainz) and Last.fm if configured
    settings = get_raw_settings()
    lfm_key = settings.get("lastfm_api_key", "")
    sources: List[str] = []
    any_network_ok = False

    wiki_data: Optional[Dict[str, Any]] = None
    mb_data: Optional[Dict[str, Any]] = None
    lfm_data: Optional[Dict[str, Any]] = None

    # Hydrate MusicBrainz artist facts offline from Open Catalog / Runtime Cache first
    if etype == "artist":
        local_mb = _lookup_local_mb_artist_bio(norm_key)
        if local_mb:
            mb_data = local_mb
            sources.append("Open Catalog" if local_mb.get("from_open_catalog") else "MusicBrainz")

    with httpx.Client(
        headers={"User-Agent": USER_AGENT, "Accept": "application/json"},
        timeout=5.0,
        follow_redirects=True,
    ) as client:
        wiki_data, wiki_ok = _fetch_wikipedia_summary(client, etype, title, subtitle)
        any_network_ok = any_network_ok or wiki_ok
        if wiki_data:
            sources.append("Wikipedia")

        if etype == "artist" and mb_data is None:
            mb_data, mb_ok = _fetch_musicbrainz_artist(client, title)
            any_network_ok = any_network_ok or mb_ok
            if mb_data:
                sources.append("MusicBrainz")

        if lfm_key and etype in ("artist", "genre"):
            lfm_data, lfm_ok = _fetch_lastfm_info(client, etype, title, lfm_key)
            any_network_ok = any_network_ok or lfm_ok
            if lfm_data and (lfm_data.get("summary") or lfm_data.get("similar_artists")):
                sources.append("Last.fm")

    summary = (wiki_data or {}).get("summary") or (lfm_data or {}).get("summary")
    short_description = (wiki_data or {}).get("short_description") or (mb_data or {}).get("disambiguation")
    origin = (mb_data or {}).get("origin")
    active_years = (mb_data or {}).get("active_years")
    artist_type = (mb_data or {}).get("artist_type")
    similar_artists = (lfm_data or {}).get("similar_artists") or []
    listeners = (lfm_data or {}).get("listeners")

    wiki_fallback_search = f"https://en.wikipedia.org/wiki/Special:Search?search={quote(title.strip())}"
    links = {
        "wikipedia": (wiki_data or {}).get("wikipedia_url") or wiki_fallback_search,
        "spotify": _lookup_spotify_url(etype, entity_key, title, subtitle),
        "musicbrainz": (mb_data or {}).get("musicbrainz_url"),
        "lastfm": (lfm_data or {}).get("lastfm_url"),
    }

    offline_fallback = not any_network_ok
    payload: Dict[str, Any] = {
        "entity_type": etype,
        "entity_key": entity_key,
        "title": title,
        "summary": summary,
        "short_description": short_description,
        "origin": origin,
        "active_years": active_years,
        "artist_type": artist_type,
        "similar_artists": similar_artists,
        "listeners": listeners,
        "sources": sources,
        "links": links,
        "cached": False,
        "offline_fallback": offline_fallback,
        "fetched_at": datetime.fromtimestamp(now_ts, tz=timezone.utc).isoformat(),
    }

    # Only persist when we actually reached the network (so offline failures retry later!)
    if not offline_fallback:
        with db_session() as conn:
            conn.execute(
                """
                INSERT INTO entity_external_info (cache_key, entity_type, entity_key, title, payload_json, fetched_at)
                VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT(cache_key) DO UPDATE SET
                    title = excluded.title,
                    payload_json = excluded.payload_json,
                    fetched_at = excluded.fetched_at
                """,
                (cache_key, etype, entity_key, title, json.dumps(payload), now_ts),
            )

    return payload
