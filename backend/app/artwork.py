import re
import threading
import time
from collections import OrderedDict
from typing import Any, Dict, Optional, Tuple
from urllib.parse import quote, urlencode

import httpx

DEEZER_API = "https://api.deezer.com"
WIKIPEDIA_SUMMARY_API = "https://en.wikipedia.org/api/rest_v1/page/summary"
MUSICBRAINZ_RG_API = "https://musicbrainz.org/ws/2/release-group/"
USER_AGENT = "SoundWeave/1.0 (open music analytics; https://github.com/soundweave)"

HIT_TTL_SECONDS = 6 * 3600   # 6 hours in memory
MISS_TTL_SECONDS = 15 * 60   # 15 minutes for misses (online)
MAX_CACHE_ENTRIES = 2000

_lock = threading.Lock()
_artwork_cache: "OrderedDict[str, Tuple[int, Optional[str]]]" = OrderedDict()


def build_artwork_url(
    entity_type: str,
    name: Optional[str],
    artist: Optional[str] = None,
) -> Optional[str]:
    """Build a lazy backend artwork endpoint URL (resolved ephemerally in memory)."""
    cleaned_name = (name or "").strip()
    if not cleaned_name:
        return None
    etype = entity_type if entity_type in ("artist", "album", "track") else "artist"
    params = {"type": etype, "name": cleaned_name}
    cleaned_artist = (artist or "").strip()
    if cleaned_artist and etype in ("album", "track"):
        params["artist"] = cleaned_artist
    return f"/api/artwork/image?{urlencode(params)}"


def clear_artwork_cache() -> None:
    with _lock:
        _artwork_cache.clear()


def _norm(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "", (text or "").strip().lower())


def _cache_get(key: str, now_ts: int) -> Tuple[bool, Optional[str]]:
    with _lock:
        entry = _artwork_cache.get(key)
        if entry is None:
            return False, None
        expires_at, url = entry
        if now_ts > expires_at:
            _artwork_cache.pop(key, None)
            return False, None
        _artwork_cache.move_to_end(key)
        return True, url


def _cache_set(key: str, url: Optional[str], ttl: int, now_ts: int) -> None:
    with _lock:
        _artwork_cache[key] = (now_ts + ttl, url)
        _artwork_cache.move_to_end(key)
        while len(_artwork_cache) > MAX_CACHE_ENTRIES:
            _artwork_cache.popitem(last=False)


def _deezer_get(client: httpx.Client, path: str, params: Dict[str, Any]) -> Tuple[Optional[Dict[str, Any]], bool]:
    try:
        resp = client.get(f"{DEEZER_API}{path}", params=params)
        if resp.status_code != 200:
            return None, True
        data = resp.json()
        if isinstance(data, dict) and data.get("error"):
            return None, True
        return data, True
    except Exception:
        return None, False


def _resolve_artist_art(client: httpx.Client, name: str) -> Tuple[Optional[str], bool]:
    data, ok = _deezer_get(client, "/search/artist", {"q": name, "limit": 6})
    items = (data or {}).get("data") or []
    target_low = name.strip().lower()
    target_norm = _norm(name)
    chosen = None
    exact = [it for it in items if (it.get("name") or "").strip().lower() == target_low]
    if exact:
        chosen = max(exact, key=lambda x: int(x.get("nb_fan") or 0))
    else:
        alnum = [it for it in items if target_norm and _norm(it.get("name") or "") == target_norm]
        if alnum:
            chosen = max(alnum, key=lambda x: int(x.get("nb_fan") or 0))
        elif items:
            chosen = items[0]
    if chosen:
        pic = chosen.get("picture_medium") or chosen.get("picture_big") or chosen.get("picture")
        if pic:
            return str(pic), True

    # Fallback: Wikipedia / Wikimedia Commons thumbnail
    try:
        wresp = client.get(f"{WIKIPEDIA_SUMMARY_API}/{quote(name.strip().replace(' ', '_'), safe='')}")
        if wresp.status_code == 200:
            wdata = wresp.json()
            thumb = (wdata.get("thumbnail") or {}).get("source")
            if thumb:
                return str(thumb), True
            return None, True
        return None, ok or (wresp.status_code == 404)
    except Exception:
        return None, ok


def _resolve_album_art(client: httpx.Client, album: str, artist: str) -> Tuple[Optional[str], bool]:
    q = f'artist:"{artist}" album:"{album}"' if artist else album
    data, ok = _deezer_get(client, "/search/album", {"q": q, "limit": 5})
    items = (data or {}).get("data") or []
    if not items and artist:
        data, ok2 = _deezer_get(client, "/search/album", {"q": f"{artist} {album}", "limit": 5})
        ok = ok or ok2
        items = (data or {}).get("data") or []
    for it in items:
        cover = it.get("cover_medium") or it.get("cover_big") or it.get("cover")
        if cover:
            return str(cover), True

    # Fallback: Cover Art Archive via MusicBrainz release-group search (verify cover exists)
    try:
        mb_q = f'releasegroup:"{album}" AND artist:"{artist}"' if artist else f'releasegroup:"{album}"'
        mb_resp = client.get(MUSICBRAINZ_RG_API, params={"query": mb_q, "fmt": "json", "limit": 1})
        if mb_resp.status_code == 200:
            rgs = mb_resp.json().get("release-groups") or []
            if rgs and rgs[0].get("id"):
                caa_url = f"https://coverartarchive.org/release-group/{rgs[0]['id']}/front-250"
                head_resp = client.head(caa_url)
                if head_resp.status_code in (200, 302, 307):
                    return caa_url, True
                return None, ok or (head_resp.status_code == 404)
            return None, True
        return None, ok or (mb_resp.status_code == 404)
    except Exception:
        return None, ok


def _resolve_track_art(client: httpx.Client, track: str, artist: str) -> Tuple[Optional[str], bool]:
    queries = [f'artist:"{artist}" track:"{track}"', f"{artist} {track}"] if artist else [track]
    any_ok = False
    for q in queries:
        data, ok = _deezer_get(client, "/search/track", {"q": q, "limit": 6})
        any_ok = any_ok or ok
        items = (data or {}).get("data") or []
        for tr in items:
            alb = tr.get("album") or {}
            cover = alb.get("cover_medium") or alb.get("cover_big") or alb.get("cover")
            if cover:
                return str(cover), True
    if artist:
        pic, ok = _resolve_artist_art(client, artist)
        return pic, any_ok or ok
    return None, any_ok


def resolve_artwork_url(
    entity_type: str,
    name: str,
    artist: str = "",
) -> Optional[str]:
    """Ephemerally resolve an artwork CDN URL using an in-memory TTL cache (never persisted to SQLite)."""
    etype = entity_type if entity_type in ("artist", "album", "track") else "artist"
    cleaned_name = (name or "").strip()
    cleaned_artist = (artist or "").strip()
    if not cleaned_name:
        return None

    cache_key = f"{etype}::{cleaned_artist.lower()}::{cleaned_name.lower()}"
    now_ts = int(time.time())
    found_in_cache, cached_url = _cache_get(cache_key, now_ts)
    if found_in_cache:
        return cached_url

    resolved: Optional[str] = None
    network_ok = False
    try:
        with httpx.Client(
            headers={"User-Agent": USER_AGENT, "Accept": "application/json"},
            timeout=4.5,
            follow_redirects=True,
        ) as client:
            if etype == "artist":
                resolved, network_ok = _resolve_artist_art(client, cleaned_name)
            elif etype == "album":
                resolved, network_ok = _resolve_album_art(client, cleaned_name, cleaned_artist)
            else:
                resolved, network_ok = _resolve_track_art(client, cleaned_name, cleaned_artist)
    except Exception:
        network_ok = False

    if resolved:
        _cache_set(cache_key, resolved, HIT_TTL_SECONDS, now_ts)
    elif network_ok:
        _cache_set(cache_key, None, MISS_TTL_SECONDS, now_ts)

    return resolved
