import re
import threading
import time
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import quote

import httpx

from .db import am_expr, artist_meta_joins, db_session
from .recommendations import GENRE_DISCOVERY_CATALOG

DEEZER_API = "https://api.deezer.com"
PREVIEW_TTL_SECONDS = 15 * 60  # 15 minutes (Deezer signed preview URLs expire after ~30-60 min)
EMPTY_TTL_SECONDS = 3 * 60
USER_AGENT = "SoundWeave/1.0 (local personal music analytics)"

_cache_lock = threading.Lock()
_preview_cache: Dict[str, Tuple[int, Dict[str, Any]]] = {}


def _now_epoch() -> int:
    return int(time.time())


def _norm(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "", (text or "").strip().lower())


def _deezer_get(client: httpx.Client, path: str, params: Optional[Dict[str, Any]] = None) -> Optional[Dict[str, Any]]:
    try:
        resp = client.get(f"{DEEZER_API}{path}", params=params)
        if resp.status_code != 200:
            return None
        data = resp.json()
        if isinstance(data, dict) and data.get("error"):
            return None
        return data
    except Exception:
        return None


def _extract_track_preview(track: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    preview = (track.get("preview") or "").strip()
    if not preview:
        return None
    artist_obj = track.get("artist") or {}
    album_obj = track.get("album") or {}
    dur = track.get("duration")
    return {
        "preview_url": preview,
        "track_title": track.get("title_short") or track.get("title") or "Preview",
        "artist_name": artist_obj.get("name") or "",
        "album_name": album_obj.get("title") or None,
        "album_image_url": album_obj.get("cover_medium") or album_obj.get("cover") or None,
        "duration_sec": int(dur) if isinstance(dur, (int, float)) and dur > 0 else None,
        "explicit": bool(track.get("explicit_lyrics")),
        "deezer_url": track.get("link") or None,
    }


def _lookup_spotify_track_url(track_title: str, artist_name: str, entity_type: str, entity_key: str) -> str:
    try:
        with db_session() as conn:
            if entity_type == "track" and entity_key:
                row = conn.execute(
                    "SELECT track_id FROM streams WHERE track_key = ? AND track_id IS NOT NULL LIMIT 1",
                    (entity_key,),
                ).fetchone()
                if row and row["track_id"]:
                    return f"https://open.spotify.com/track/{row['track_id']}"
            if track_title and artist_name:
                row = conn.execute(
                    """
                    SELECT track_id FROM streams
                    WHERE lower(track_name) = lower(?) AND lower(artist_name) = lower(?)
                      AND track_id IS NOT NULL
                    LIMIT 1
                    """,
                    (track_title.strip(), artist_name.strip()),
                ).fetchone()
                if row and row["track_id"]:
                    return f"https://open.spotify.com/track/{row['track_id']}"
    except Exception:
        pass
    q = f"{track_title} {artist_name}".strip()
    return f"https://open.spotify.com/search/{quote(q)}" if q else "https://open.spotify.com/"


def _preview_for_artist(client: httpx.Client, artist_name: str) -> Optional[Dict[str, Any]]:
    cleaned = artist_name.strip()
    if not cleaned:
        return None

    # 1. Exact artist lookup (break ties by highest nb_fan) -> #1 top track by this artist
    search = _deezer_get(client, "/search/artist", params={"q": cleaned, "limit": 6})
    artists = (search or {}).get("data") or []
    target_norm = _norm(cleaned)
    exact_matches = [cand for cand in artists if target_norm and _norm(cand.get("name") or "") == target_norm]
    if exact_matches:
        chosen = max(exact_matches, key=lambda c: int(c.get("nb_fan") or 0))
    else:
        chosen = artists[0] if artists else None

    if chosen and chosen.get("id"):
        chosen_id = chosen["id"]
        top = _deezer_get(client, f"/artist/{chosen_id}/top", params={"limit": 15})
        top_tracks = (top or {}).get("data") or []

        # Pass 1: Prefer tracks where the requested artist is the primary artist (skip features/collabs by others)
        for tr in top_tracks:
            tr_artist = tr.get("artist") or {}
            if tr_artist.get("id") == chosen_id or (target_norm and _norm(tr_artist.get("name") or "") == target_norm):
                found = _extract_track_preview(tr)
                if found:
                    return found

        # Pass 2: Fallback to any playable track on the artist's top list (e.g. featured-only vocalists)
        for tr in top_tracks:
            found = _extract_track_preview(tr)
            if found:
                return found

    # 2. Direct track search fallback
    tracks = (_deezer_get(client, "/search/track", params={"q": f'artist:"{cleaned}"', "limit": 5}) or {}).get("data") or []
    for tr in tracks:
        found = _extract_track_preview(tr)
        if found:
            return found

    return None


def _preview_for_track(client: httpx.Client, track_name: str, artist_name: str = "") -> Optional[Dict[str, Any]]:
    t_clean = track_name.strip()
    a_clean = artist_name.strip()
    if not t_clean:
        return None

    queries: List[str] = []
    if a_clean:
        queries.append(f'artist:"{a_clean}" track:"{t_clean}"')
        queries.append(f"{a_clean} {t_clean}")
    else:
        queries.append(t_clean)

    t_norm = _norm(t_clean)
    a_norm = _norm(a_clean)

    for q in queries:
        data = _deezer_get(client, "/search/track", params={"q": q, "limit": 10})
        items = (data or {}).get("data") or []
        if not items:
            continue
        # Pass 1: Prefer track matching both title and artist
        for tr in items:
            cand_t = _norm(tr.get("title") or "")
            cand_a = _norm(((tr.get("artist") or {}).get("name")) or "")
            title_ok = bool(t_norm and cand_t and (t_norm in cand_t or cand_t in t_norm))
            artist_ok = (not a_norm) or bool(cand_a and (a_norm in cand_a or cand_a in a_norm))
            if title_ok and artist_ok:
                found = _extract_track_preview(tr)
                if found:
                    return found
        # Pass 2: If no artist was specified, allow first playable title match
        if not a_norm:
            for tr in items:
                found = _extract_track_preview(tr)
                if found:
                    return found

    return None


def _lookup_top_local_artist_for_genre(genre_name: str, dataset_id: Optional[int] = None) -> Optional[str]:
    try:
        p_genre = am_expr("primary_broad_genre")
        b_genres = am_expr("broad_genres_json")
        r_genres = am_expr("raw_genres_json")
        with db_session() as conn:
            if dataset_id is not None:
                row = conn.execute(
                    f"""
                    SELECT MAX(s.artist_name) AS artist_name, COUNT(*) AS plays
                    FROM streams s
                    {artist_meta_joins("s.artist_key")}
                    WHERE s.dataset_id = ? AND s.media_type = 'music'
                      AND (
                        {p_genre} = ?
                        OR {b_genres} LIKE ?
                        OR {r_genres} LIKE ?
                      )
                    GROUP BY s.artist_key
                    ORDER BY plays DESC
                    LIMIT 1
                    """,
                    (dataset_id, genre_name, f'%"{genre_name}"%', f'%"{genre_name.lower()}"%'),
                ).fetchone()
                if row and row["artist_name"]:
                    return str(row["artist_name"])

            row = conn.execute(
                """
                SELECT artist_name
                FROM catalog.catalog_artists
                WHERE primary_broad_genre = ?
                   OR broad_genres_json LIKE ?
                   OR raw_genres_json LIKE ?
                ORDER BY COALESCE(popularity, 0) DESC
                LIMIT 1
                """,
                (genre_name, f'%"{genre_name}"%', f'%"{genre_name.lower()}"%'),
            ).fetchone()
            if row and row["artist_name"]:
                return str(row["artist_name"])

            row = conn.execute(
                """
                SELECT artist_name
                FROM rtcache.rt_artist_metadata
                WHERE primary_broad_genre = ?
                   OR broad_genres_json LIKE ?
                   OR raw_genres_json LIKE ?
                ORDER BY COALESCE(popularity, 0) DESC
                LIMIT 1
                """,
                (genre_name, f'%"{genre_name}"%', f'%"{genre_name.lower()}"%'),
            ).fetchone()
            if row and row["artist_name"]:
                return str(row["artist_name"])
    except Exception:
        return None
    return None


def _preview_for_genre(
    client: httpx.Client,
    genre_name: str,
    primary_genre: str = "",
    dataset_id: Optional[int] = None,
) -> Optional[Dict[str, Any]]:
    cleaned = genre_name.strip()
    if not cleaned:
        return None

    # Build targeted playlist queries (prefer curated genre terms when matching a broad SoundWeave genre)
    playlist_queries: List[str] = []
    for k, v in GENRE_DISCOVERY_CATALOG.items():
        if k.lower() == cleaned.lower():
            tag = v.get("lastfm_tag") or cleaned
            playlist_queries.append(f"{tag} classics")
            terms = v.get("search_terms") or []
            if terms:
                playlist_queries.append(str(terms[0]))
            break
    if not playlist_queries:
        playlist_queries.append(cleaned)
        playlist_queries.append(f"{cleaned} essentials")

    # 1. Canonical genre/subgenre playlist lookup (returns musically representative tracks,
    # avoiding Deezer's /genre/{id}/artists chart pollution or literal track-title matches)
    for pq in playlist_queries:
        playlists = (_deezer_get(client, "/search/playlist", params={"q": pq, "limit": 5}) or {}).get("data") or []
        # Prefer playlists with a meaningful number of tracks whose title matches the genre term
        pq_tokens = [tok for tok in _norm(pq) if tok]
        playlists_sorted = sorted(
            playlists,
            key=lambda p: (
                1 if _norm(cleaned) in _norm(p.get("title") or "") else 0,
                int(p.get("nb_tracks") or 0),
            ),
            reverse=True,
        )
        for pl in playlists_sorted[:3]:
            pid = pl.get("id")
            if not pid:
                continue
            pl_tracks = (_deezer_get(client, f"/playlist/{pid}/tracks", params={"limit": 8}) or {}).get("data") or []
            for tr in pl_tracks:
                found = _extract_track_preview(tr)
                if found:
                    return found
        _ = pq_tokens

    # 2. Direct Deezer track search for the genre/subgenre tag
    tracks = (_deezer_get(client, "/search/track", params={"q": cleaned, "limit": 8}) or {}).get("data") or []
    for tr in tracks:
        found = _extract_track_preview(tr)
        if found:
            return found

    # 3. Fallback to user's top local artist in that genre (or broad parent genre)
    fallback_artist = _lookup_top_local_artist_for_genre(cleaned, dataset_id)
    if not fallback_artist and primary_genre and primary_genre.lower() != cleaned.lower():
        fallback_artist = _lookup_top_local_artist_for_genre(primary_genre, dataset_id)
    if fallback_artist:
        return _preview_for_artist(client, fallback_artist)

    return None


def get_graph_audio_preview(
    entity_type: str,
    entity_key: str,
    title: str,
    subtitle: str = "",
    dataset_id: Optional[int] = None,
    refresh: bool = False,
) -> Dict[str, Any]:
    """Fetch a 30-second Deezer MP3 preview URL with short-lived 15-minute caching."""
    etype = entity_type if entity_type in ("artist", "track", "genre") else "artist"
    cache_key = f"{etype}::{(entity_key or title).strip().lower()}::{subtitle.strip().lower()}"
    now_ts = _now_epoch()

    if not refresh:
        with _cache_lock:
            hit = _preview_cache.get(cache_key)
            if hit:
                fetched_at, payload = hit
                ttl = PREVIEW_TTL_SECONDS if payload.get("preview_url") else EMPTY_TTL_SECONDS
                if (now_ts - fetched_at) <= ttl:
                    return {**payload, "cached": True}

    result: Optional[Dict[str, Any]] = None
    with httpx.Client(
        headers={"User-Agent": USER_AGENT, "Accept": "application/json"},
        timeout=4.5,
        follow_redirects=True,
    ) as client:
        if etype == "track":
            result = _preview_for_track(client, title, subtitle)
        elif etype == "genre":
            result = _preview_for_genre(client, title, primary_genre=subtitle, dataset_id=dataset_id)
        else:
            result = _preview_for_artist(client, title)

    spotify_url = (
        _lookup_spotify_track_url(result["track_title"], result["artist_name"], etype, entity_key)
        if result
        else None
    )

    payload: Dict[str, Any] = {
        "entity_type": etype,
        "entity_key": entity_key,
        "preview_url": result["preview_url"] if result else None,
        "track_title": result["track_title"] if result else None,
        "artist_name": result["artist_name"] if result else None,
        "album_name": result["album_name"] if result else None,
        "album_image_url": result["album_image_url"] if result else None,
        "duration_sec": result["duration_sec"] if result else None,
        "explicit": result["explicit"] if result else False,
        "spotify_url": spotify_url,
        "deezer_url": result["deezer_url"] if result else None,
        "source": "deezer" if result else None,
        "cached": False,
    }

    with _cache_lock:
        if len(_preview_cache) > 500:
            # Trim oldest entries to keep memory bounded
            oldest = sorted(_preview_cache.items(), key=lambda kv: kv[1][0])[:100]
            for old_k, _ in oldest:
                _preview_cache.pop(old_k, None)
        _preview_cache[cache_key] = (now_ts, payload)

    return payload
