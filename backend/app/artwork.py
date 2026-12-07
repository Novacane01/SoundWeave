import re
import threading
import time
import unicodedata
from collections import OrderedDict
from typing import Any, Dict, Optional, Tuple
from urllib.parse import quote, urlencode, urlparse

import httpx

from . import db as db_mod

DEEZER_API = "https://api.deezer.com"
WIKIPEDIA_SUMMARY_API = "https://en.wikipedia.org/api/rest_v1/page/summary"
WIKIPEDIA_SEARCH_API = "https://en.wikipedia.org/w/api.php"
MUSICBRAINZ_RG_API = "https://musicbrainz.org/ws/2/release-group/"
USER_AGENT = "SoundWeave/1.0 (open music analytics; https://github.com/soundweave)"

HIT_TTL_SECONDS = 12 * 3600           # 12 hours in memory
MISS_TTL_SECONDS = 15 * 60            # 15 minutes for verified clean misses
OPEN_ARTWORK_DB_TTL_SECONDS = 30 * 86400  # 30 days in Runtime Cache for open-licensed hits
MAX_CACHE_ENTRIES = 6000

# Bound concurrent Deezer requests and gently pace them under Deezer's ~50 req/5s quota
DEEZER_MAX_CONCURRENCY = 4
DEEZER_MIN_INTERVAL_SEC = 0.08

_DEEZER_PLACEHOLDER_MARKERS = (
    "d41d8cd98f00b204e9800998ecf8427e",  # MD5 of empty string (Deezer default silhouette)
    "/images/artist//",
    "/images/cover//",
    "/images/artist/0/",
    "/images/cover/0/",
)

_lock = threading.Lock()
_artwork_cache: "OrderedDict[str, Tuple[int, Optional[str]]]" = OrderedDict()

_inflight_lock = threading.Lock()
_inflight: Dict[str, Tuple[threading.Event, list]] = {}

_deezer_sem = threading.Semaphore(DEEZER_MAX_CONCURRENCY)
_deezer_pace_lock = threading.Lock()
_deezer_last_ts = 0.0


def build_artwork_url(
    entity_type: str,
    name: Optional[str],
    artist: Optional[str] = None,
) -> Optional[str]:
    """Build a lazy backend artwork endpoint URL."""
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
    raw = (text or "").strip().lower()
    if not raw:
        return ""
    decomposed = unicodedata.normalize("NFKD", raw)
    stripped = "".join(ch for ch in decomposed if not unicodedata.combining(ch))
    return re.sub(r"[^\w]+", "", stripped, flags=re.UNICODE)


def _is_deezer_placeholder(url: Optional[str]) -> bool:
    if not url:
        return True
    low = url.strip().lower()
    return any(marker in low for marker in _DEEZER_PLACEHOLDER_MARKERS)


def _open_artwork_source(url: Optional[str]) -> Optional[str]:
    """Return open-licensed source tag only for Wikimedia / Cover Art Archive URLs (ADR-0003)."""
    if not url:
        return None
    try:
        host = (urlparse(url).hostname or "").lower()
    except Exception:
        return None
    if host.endswith("wikimedia.org") or host.endswith("wikipedia.org"):
        return "wikimedia"
    if host.endswith("coverartarchive.org") or host.endswith("archive.org"):
        return "coverartarchive"
    return None


def _db_get_open_artwork(cache_key: str, now_ts: int) -> Optional[str]:
    try:
        with db_mod.db_session() as conn:
            row = conn.execute(
                "SELECT url, fetched_at FROM rtcache.open_artwork_cache WHERE cache_key = ?",
                (cache_key,),
            ).fetchone()
            if not row:
                return None
            if now_ts - int(row["fetched_at"] or 0) > OPEN_ARTWORK_DB_TTL_SECONDS:
                conn.execute("DELETE FROM rtcache.open_artwork_cache WHERE cache_key = ?", (cache_key,))
                return None
            url = str(row["url"] or "").strip()
            return url or None
    except Exception:
        return None


def _db_set_open_artwork(cache_key: str, url: str, source: str, now_ts: int) -> None:
    try:
        with db_mod.db_session() as conn:
            conn.execute(
                """
                INSERT INTO rtcache.open_artwork_cache (cache_key, url, source, fetched_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(cache_key) DO UPDATE SET
                    url = excluded.url,
                    source = excluded.source,
                    fetched_at = excluded.fetched_at
                """,
                (cache_key, url, source, now_ts),
            )
    except Exception:
        pass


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


def _pace_deezer() -> None:
    global _deezer_last_ts
    if DEEZER_MIN_INTERVAL_SEC <= 0:
        return
    with _deezer_pace_lock:
        now = time.monotonic()
        wait = DEEZER_MIN_INTERVAL_SEC - (now - _deezer_last_ts)
        if wait > 0:
            time.sleep(wait)
        _deezer_last_ts = time.monotonic()


def _deezer_get(client: httpx.Client, path: str, params: Dict[str, Any]) -> Tuple[Optional[Dict[str, Any]], bool]:
    """Query Deezer with bounded concurrency & pacing. Returns (data, network_ok).

    Quota errors (HTTP 200 with {"error": ...}) and 429/5xx return network_ok=False so they
    are NEVER negative-cached as clean misses.
    """
    with _deezer_sem:
        _pace_deezer()
        try:
            resp = client.get(f"{DEEZER_API}{path}", params=params)
            if resp.status_code == 404:
                return None, True
            if resp.status_code != 200:
                return None, False
            data = resp.json()
            if isinstance(data, dict) and data.get("error"):
                return None, False
            return data, True
        except Exception:
            return None, False


def _fetch_wiki_summary_thumb(client: httpx.Client, title: str) -> Tuple[Optional[str], bool, bool]:
    """Fetch Wikipedia REST summary thumbnail. Returns (thumb_url, is_disambiguation, request_ok)."""
    try:
        slug = quote(title.strip().replace(" ", "_"), safe="")
        wresp = client.get(f"{WIKIPEDIA_SUMMARY_API}/{slug}")
        if wresp.status_code == 200:
            wdata = wresp.json()
            if wdata.get("type") == "disambiguation":
                return None, True, True
            thumb = (wdata.get("thumbnail") or {}).get("source")
            if thumb:
                return str(thumb), False, True
            return None, False, True
        return None, False, wresp.status_code == 404
    except Exception:
        return None, False, False


def _resolve_wikipedia_artist_art(client: httpx.Client, name: str) -> Tuple[Optional[str], bool]:
    thumb, is_disambig, direct_ok = _fetch_wiki_summary_thumb(client, name)
    if thumb:
        return thumb, True

    # Fallback: MediaWiki search for disambiguated music pages (e.g. "Metric (band)")
    target_norm = _norm(name)
    try:
        sresp = client.get(
            WIKIPEDIA_SEARCH_API,
            params={
                "action": "query",
                "list": "search",
                "srsearch": f'"{name}" (band OR musician OR singer OR rapper OR DJ)',
                "srlimit": 4,
                "format": "json",
            },
        )
        if sresp.status_code == 200:
            hits = ((sresp.json().get("query") or {}).get("search") or [])
            tried = {name.strip().lower()}
            for hit in hits:
                title = (hit.get("title") or "").strip()
                if not title or title.lower() in tried:
                    continue
                base_title = re.sub(r"\s*\([^)]*\)\s*$", "", title).strip()
                if target_norm and _norm(base_title) != target_norm and not _norm(title).startswith(target_norm):
                    continue
                tried.add(title.lower())
                cand_thumb, _, _ = _fetch_wiki_summary_thumb(client, title)
                if cand_thumb:
                    return cand_thumb, True
            return None, direct_ok or True
        return None, direct_ok
    except Exception:
        return None, direct_ok


def _resolve_artist_art(client: httpx.Client, name: str) -> Tuple[Optional[str], bool]:
    data, deezer_ok = _deezer_get(client, "/search/artist", {"q": name, "limit": 6})
    items = (data or {}).get("data") or []
    target_low = name.strip().lower()
    target_norm = _norm(name)

    def _valid_pic(it: Dict[str, Any]) -> Optional[str]:
        for field in ("picture_medium", "picture_big", "picture"):
            val = it.get(field)
            if val and not _is_deezer_placeholder(str(val)):
                return str(val)
        return None

    chosen = None
    exact = [it for it in items if (it.get("name") or "").strip().lower() == target_low]
    if exact:
        with_pic = [it for it in exact if _valid_pic(it)]
        chosen = max(with_pic or exact, key=lambda x: int(x.get("nb_fan") or 0))
    else:
        alnum = [it for it in items if target_norm and _norm(it.get("name") or "") == target_norm]
        if alnum:
            with_pic = [it for it in alnum if _valid_pic(it)]
            chosen = max(with_pic or alnum, key=lambda x: int(x.get("nb_fan") or 0))
        elif items:
            # Only accept a non-exact first hit if its normalized name is closely related
            first_norm = _norm(items[0].get("name") or "")
            if not target_norm or first_norm == target_norm or target_norm in first_norm or first_norm in target_norm:
                chosen = items[0]

    if chosen:
        pic = _valid_pic(chosen)
        if pic:
            return pic, True

    # Fallback: Wikipedia / Wikimedia Commons thumbnail (with MediaWiki search for disambiguation)
    wiki_thumb, wiki_ok = _resolve_wikipedia_artist_art(client, name)
    if wiki_thumb:
        return wiki_thumb, True

    # Only treat a miss as definitive if Deezer actually responded cleanly (not quota/network error)
    return None, bool(deezer_ok and wiki_ok)


def _resolve_album_art(client: httpx.Client, album: str, artist: str) -> Tuple[Optional[str], bool]:
    q = f'artist:"{artist}" album:"{album}"' if artist else album
    data, deezer_ok = _deezer_get(client, "/search/album", {"q": q, "limit": 5})
    items = (data or {}).get("data") or []
    if not items and artist:
        data, ok2 = _deezer_get(client, "/search/album", {"q": f"{artist} {album}", "limit": 5})
        deezer_ok = deezer_ok and ok2
        items = (data or {}).get("data") or []
    for it in items:
        for field in ("cover_medium", "cover_big", "cover"):
            cover = it.get(field)
            if cover and not _is_deezer_placeholder(str(cover)):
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
                return None, bool(deezer_ok and head_resp.status_code == 404)
            return None, deezer_ok
        return None, bool(deezer_ok and mb_resp.status_code == 404)
    except Exception:
        return None, False


def _resolve_track_art(client: httpx.Client, track: str, artist: str) -> Tuple[Optional[str], bool]:
    queries = [f'artist:"{artist}" track:"{track}"', f"{artist} {track}"] if artist else [track]
    all_deezer_ok = True
    for q in queries:
        data, ok = _deezer_get(client, "/search/track", {"q": q, "limit": 6})
        all_deezer_ok = all_deezer_ok and ok
        items = (data or {}).get("data") or []
        for tr in items:
            alb = tr.get("album") or {}
            for field in ("cover_medium", "cover_big", "cover"):
                cover = alb.get(field)
                if cover and not _is_deezer_placeholder(str(cover)):
                    return str(cover), True
    if artist:
        pic, ok = _resolve_artist_art(client, artist)
        if pic:
            return pic, True
        return None, bool(all_deezer_ok and ok)
    return None, all_deezer_ok


def resolve_artwork_with_meta(
    entity_type: str,
    name: str,
    artist: str = "",
) -> Tuple[Optional[str], bool]:
    """Resolve an artwork URL and whether the result is definitive (safe to cache).

    Per ADR-0003:
    - Deezer URLs stay strictly in memory (in-memory LRU TTL cache only).
    - Open-licensed Wikimedia / Cover Art Archive hits also persist in rtcache.open_artwork_cache.
    - Quota / network errors return (None, False) and are never negative-cached.
    """
    etype = entity_type if entity_type in ("artist", "album", "track") else "artist"
    cleaned_name = (name or "").strip()
    cleaned_artist = (artist or "").strip()
    if not cleaned_name:
        return None, True

    cache_key = f"{etype}::{cleaned_artist.lower()}::{cleaned_name.lower()}"
    now_ts = int(time.time())
    found_in_cache, cached_url = _cache_get(cache_key, now_ts)
    if found_in_cache:
        return cached_url, True

    # Check Runtime Cache for previously resolved open-licensed (Wikimedia / Cover Art Archive) hits
    open_url = _db_get_open_artwork(cache_key, now_ts)
    if open_url:
        _cache_set(cache_key, open_url, HIT_TTL_SECONDS, now_ts)
        return open_url, True

    # Single-flight deduplication across concurrent requests for the same artwork key
    is_leader = False
    with _inflight_lock:
        existing = _inflight.get(cache_key)
        if existing is None:
            evt = threading.Event()
            box: list = []
            _inflight[cache_key] = (evt, box)
            is_leader = True
        else:
            evt, box = existing

    if not is_leader:
        evt.wait(timeout=10.0)
        if box:
            return box[0]
        return None, False

    resolved: Optional[str] = None
    definitive = False
    try:
        with httpx.Client(
            headers={"User-Agent": USER_AGENT, "Accept": "application/json"},
            timeout=6.0,
            follow_redirects=True,
        ) as client:
            if etype == "artist":
                resolved, definitive = _resolve_artist_art(client, cleaned_name)
            elif etype == "album":
                resolved, definitive = _resolve_album_art(client, cleaned_name, cleaned_artist)
            else:
                resolved, definitive = _resolve_track_art(client, cleaned_name, cleaned_artist)
    except Exception:
        definitive = False
    finally:
        now_done = int(time.time())
        if resolved:
            _cache_set(cache_key, resolved, HIT_TTL_SECONDS, now_done)
            open_src = _open_artwork_source(resolved)
            if open_src:
                _db_set_open_artwork(cache_key, resolved, open_src, now_done)
            result = (resolved, True)
        elif definitive:
            _cache_set(cache_key, None, MISS_TTL_SECONDS, now_done)
            result = (None, True)
        else:
            result = (None, False)

        with _inflight_lock:
            box.append(result)
            evt.set()
            _inflight.pop(cache_key, None)

    return result


def resolve_artwork_url(
    entity_type: str,
    name: str,
    artist: str = "",
) -> Optional[str]:
    """Ephemerally resolve an artwork CDN URL (with open-licensed hits cached in Runtime Cache)."""
    url, _ = resolve_artwork_with_meta(entity_type=entity_type, name=name, artist=artist)
    return url
