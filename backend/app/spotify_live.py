import json
import math
import time
from collections import Counter, defaultdict
from datetime import datetime, timezone
from statistics import median
from typing import Any, Dict, List, Optional, Tuple

import httpx

from .artwork import build_artwork_url
from .db import db_session, resolve_artists
from .graph import _label_propagation_communities, format_community_summary
from .ingest import normalize_key, parse_timestamp
from .popularity import (
    compute_uniqueness_profile,
    ensure_artists_popularity,
    resolve_ephemeral_deezer_popularity,
    uniqueness_tier_label,
)
from .spotify_auth import (
    SPOTIFY_API_BASE,
    SpotifyAuthError,
    _extract_spotify_error,
    _get_active_account_row,
    get_valid_access_token,
    refresh_access_token,
)
from .taxonomy import classify_artist_genres, load_overrides, map_tag_to_broad

VALID_TIME_RANGES = ("short_term", "medium_term", "long_term")
TIME_RANGE_LABELS: Dict[str, str] = {
    "short_term": "Last 4 Weeks",
    "medium_term": "Last 6 Months",
    "long_term": "Last 12 Months",
}
LIVE_CACHE_TTL_SECONDS = 300  # 5 minutes


def _now_epoch() -> int:
    return int(time.time())


def _pick_image(images: Optional[List[Dict[str, Any]]]) -> Optional[str]:
    if not images:
        return None
    if len(images) > 1 and images[1].get("url"):
        return images[1]["url"]
    return images[0].get("url")


def _extract_release_year(release_date: Optional[str]) -> Optional[int]:
    if not release_date or len(release_date) < 4:
        return None
    prefix = release_date[:4]
    return int(prefix) if prefix.isdigit() else None


def _uniqueness_tier(score: Optional[int]) -> str:
    if score is None:
        return "Unavailable"
    if score >= 68:
        return "Deep Cut Hunter"
    if score >= 52:
        return "Indie Explorer"
    if score >= 36:
        return "Balanced Taste"
    return "Mainstream Pulse"


def _spotify_authed_get(
    client: httpx.Client,
    path: str,
    token: str,
    params: Optional[Dict[str, Any]] = None,
) -> Tuple[httpx.Response, str]:
    url = f"{SPOTIFY_API_BASE}{path}"
    resp = client.get(url, headers={"Authorization": f"Bearer {token}"}, params=params)
    if resp.status_code == 401:
        refresh_access_token(verify_profile=False)
        token = get_valid_access_token()
        resp = client.get(url, headers={"Authorization": f"Bearer {token}"}, params=params)
    elif resp.status_code == 429:
        wait_s = int(resp.headers.get("Retry-After", "2") or "2")
        time.sleep(min(max(wait_s, 1), 6))
        resp = client.get(url, headers={"Authorization": f"Bearer {token}"}, params=params)
    return resp, token


def _fetch_raw_snapshot(spotify_user_id: str, refresh: bool = False) -> Tuple[Dict[str, Any], int, bool]:
    """Fetch (or load cached) raw Spotify top lists + recently played for the active account.

    Returns (snapshot_dict, fetched_at_epoch, from_cache).
    """
    cache_key = f"live_snapshot::{spotify_user_id}"
    now_ts = _now_epoch()

    if not refresh:
        with db_session() as conn:
            row = conn.execute(
                "SELECT payload_json, fetched_at FROM spotify_live_cache WHERE cache_key = ?",
                (cache_key,),
            ).fetchone()
            if row and (now_ts - int(row["fetched_at"])) <= LIVE_CACHE_TTL_SECONDS:
                try:
                    return json.loads(row["payload_json"]), int(row["fetched_at"]), True
                except Exception:
                    pass

    token = get_valid_access_token()
    warnings: List[str] = []
    top_artists: Dict[str, List[Dict[str, Any]]] = {tr: [] for tr in VALID_TIME_RANGES}
    top_tracks: Dict[str, List[Dict[str, Any]]] = {tr: [] for tr in VALID_TIME_RANGES}
    recently_played_items: List[Dict[str, Any]] = []
    saved_tracks_items: List[Dict[str, Any]] = []

    with httpx.Client(
        headers={"User-Agent": "SpotifyStatsStudio/1.0 (local personal analytics)"},
        timeout=20.0,
    ) as client:
        for tr in VALID_TIME_RANGES:
            resp, token = _spotify_authed_get(
                client,
                "/me/top/artists",
                token,
                params={"time_range": tr, "limit": 50},
            )
            if resp.status_code == 200:
                top_artists[tr] = (resp.json().get("items")) or []
            else:
                warnings.append(f"Top artists ({tr}): {_extract_spotify_error(resp)}")

            resp, token = _spotify_authed_get(
                client,
                "/me/top/tracks",
                token,
                params={"time_range": tr, "limit": 50},
            )
            if resp.status_code == 200:
                top_tracks[tr] = (resp.json().get("items")) or []
            else:
                warnings.append(f"Top tracks ({tr}): {_extract_spotify_error(resp)}")

        resp, token = _spotify_authed_get(
            client,
            "/me/player/recently-played",
            token,
            params={"limit": 50},
        )
        if resp.status_code == 200:
            recently_played_items = (resp.json().get("items")) or []
        else:
            warnings.append(f"Recently played: {_extract_spotify_error(resp)}")

        resp, token = _spotify_authed_get(
            client,
            "/me/tracks",
            token,
            params={"limit": 50},
        )
        if resp.status_code == 200:
            saved_tracks_items = (resp.json().get("items")) or []
        # Note: silently skip saved tracks if user-library-read wasn't granted on an older token

    # Persist newly fetched recently-played items into local archive (deduplicated)
    if recently_played_items:
        rows_to_insert: List[Tuple[Any, ...]] = []
        for entry in recently_played_items:
            played_at = entry.get("played_at")
            track = entry.get("track") or {}
            track_id = track.get("id")
            if not played_at or not track_id:
                continue
            parsed = parse_timestamp(played_at)
            epoch = parsed[0] if parsed else now_ts
            artists = track.get("artists") or []
            primary_artist = artists[0].get("name") if artists else "Unknown Artist"
            album = track.get("album") or {}
            rows_to_insert.append((
                spotify_user_id,
                played_at,
                epoch,
                track_id,
                track.get("name") or "Unknown Track",
                primary_artist,
                album.get("name"),
                _pick_image(album.get("images")),
                track.get("duration_ms"),
                track.get("popularity"),
                (track.get("external_urls") or {}).get("spotify"),
                normalize_key(primary_artist),
            ))
        if rows_to_insert:
            with db_session() as conn:
                conn.executemany(
                    """
                    INSERT OR IGNORE INTO spotify_recent_plays (
                        spotify_user_id, played_at, played_at_epoch, track_id,
                        track_name, artist_name, album_name, album_image_url,
                        duration_ms, popularity, track_url, artist_key
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    rows_to_insert,
                )

    snapshot = {
        "top_artists": top_artists,
        "top_tracks": top_tracks,
        "recently_played": recently_played_items,
        "saved_tracks": saved_tracks_items,
        "warnings": warnings,
    }
    fetched_at = _now_epoch()
    with db_session() as conn:
        conn.execute(
            """
            INSERT INTO spotify_live_cache (cache_key, spotify_user_id, payload_json, fetched_at)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(cache_key) DO UPDATE SET
                payload_json = excluded.payload_json,
                fetched_at = excluded.fetched_at
            """,
            (cache_key, spotify_user_id, json.dumps(snapshot), fetched_at),
        )

    return snapshot, fetched_at, False


def _load_local_artist_genres(artist_keys: List[str]) -> Dict[str, Dict[str, Any]]:
    if not artist_keys:
        return {}
    unique_keys = list({k for k in artist_keys if k})
    if not unique_keys:
        return {}
    with db_session() as conn:
        resolved = resolve_artists(conn, unique_keys)
    out: Dict[str, Dict[str, Any]] = {}
    for ak, meta in resolved.items():
        out[ak] = {
            "primary_broad_genre": meta.get("primary_broad_genre") or "",
            "broad_genres": meta.get("broad_genres") or [],
            "raw_genres": meta.get("raw_genres") or [],
            "image_url": build_artwork_url("artist", meta.get("artist_name") or ak),
            "popularity": meta.get("popularity"),
        }
    return out


def _load_static_counts(
    dataset_id: Optional[int],
    artist_keys: List[str],
    track_keys: List[str],
    album_keys: List[str],
) -> Tuple[Dict[str, int], Dict[str, int], Dict[str, int]]:
    if not dataset_id:
        return {}, {}, {}
    artist_counts: Dict[str, int] = {}
    track_counts: Dict[str, int] = {}
    album_counts: Dict[str, int] = {}

    with db_session() as conn:
        u_artists = list({k for k in artist_keys if k})
        if u_artists:
            ph = ",".join("?" for _ in u_artists)
            rows = conn.execute(
                f"""
                SELECT artist_key, COUNT(*) AS plays
                FROM streams
                WHERE dataset_id = ? AND media_type = 'music' AND artist_key IN ({ph})
                GROUP BY artist_key
                """,
                [dataset_id, *u_artists],
            ).fetchall()
            artist_counts = {r["artist_key"]: int(r["plays"]) for r in rows}

        u_tracks = list({k for k in track_keys if k})
        if u_tracks:
            ph = ",".join("?" for _ in u_tracks)
            rows = conn.execute(
                f"""
                SELECT track_key, COUNT(*) AS plays
                FROM streams
                WHERE dataset_id = ? AND media_type = 'music' AND track_key IN ({ph})
                GROUP BY track_key
                """,
                [dataset_id, *u_tracks],
            ).fetchall()
            track_counts = {r["track_key"]: int(r["plays"]) for r in rows}

        u_albums = list({k for k in album_keys if k})
        if u_albums:
            ph = ",".join("?" for _ in u_albums)
            rows = conn.execute(
                f"""
                SELECT album_key, COUNT(*) AS plays
                FROM streams
                WHERE dataset_id = ? AND media_type = 'music' AND album_key IN ({ph})
                GROUP BY album_key
                """,
                [dataset_id, *u_albums],
            ).fetchall()
            album_counts = {r["album_key"]: int(r["plays"]) for r in rows}

    return artist_counts, track_counts, album_counts


def _resolve_artist_genres(
    artist_key: Optional[str],
    spotify_genres: List[str],
    local_meta: Dict[str, Dict[str, Any]],
    overrides: Dict[str, Any],
) -> Tuple[str, List[str], List[str]]:
    cached = local_meta.get(artist_key or "")
    combined_raw: List[str] = list(spotify_genres or [])
    if cached and cached.get("raw_genres"):
        for tag in cached["raw_genres"]:
            if tag not in combined_raw:
                combined_raw.append(tag)

    # Check if explicit artist override or combined raw tags produce classification
    cleaned, broads, primary = classify_artist_genres(artist_key or "", combined_raw, overrides)
    if primary:
        return primary, broads, cleaned
    if cached and cached.get("primary_broad_genre"):
        return (
            cached["primary_broad_genre"],
            cached.get("broad_genres") or [cached["primary_broad_genre"]],
            cached.get("raw_genres") or [],
        )
    return "Unclassified", [], cleaned


def _compute_trend(
    time_range: str,
    rank: int,
    item_id: str,
    long_ranks: Dict[str, int],
    short_ranks: Dict[str, int],
) -> Dict[str, Any]:
    if time_range == "long_term":
        # Compare 12-month staple against recent 4-week momentum
        st_rank = short_ranks.get(item_id)
        if st_rank is not None:
            delta = rank - st_rank  # positive means currently ranked higher in 4w than 12m
            if delta >= 3:
                status = "up"
            elif delta <= -3:
                status = "down"
            else:
                status = "steady"
            return {
                "trend": status,
                "rank_delta": delta,
                "compare_rank": st_rank,
                "compare_label": f"#{st_rank} in 4w",
            }
        return {
            "trend": "cooling",
            "rank_delta": None,
            "compare_rank": None,
            "compare_label": "Not in 4w top 50",
        }
    else:
        # Compare 4w or 6m rank against 12m baseline
        lt_rank = long_ranks.get(item_id)
        if lt_rank is None:
            return {
                "trend": "new",
                "rank_delta": None,
                "compare_rank": None,
                "compare_label": "New vs 12m",
            }
        delta = lt_rank - rank  # positive means moved UP in rank compared to 12m
        if delta > 0:
            status = "up"
        elif delta < 0:
            status = "down"
        else:
            status = "steady"
        return {
            "trend": status,
            "rank_delta": delta,
            "compare_rank": lt_rank,
            "compare_label": f"#{lt_rank} in 12m",
        }


def get_live_overview(
    time_range: str = "long_term",
    dataset_id: Optional[int] = None,
    refresh: bool = False,
) -> Dict[str, Any]:
    if time_range not in VALID_TIME_RANGES:
        time_range = "long_term"

    account = _get_active_account_row()
    if not account:
        return {
            "connected": False,
            "time_range": time_range,
            "time_range_label": TIME_RANGE_LABELS[time_range],
        }

    spotify_user_id = account["spotify_user_id"]
    snapshot, fetched_at, from_cache = _fetch_raw_snapshot(spotify_user_id, refresh=refresh)

    raw_artists = (snapshot.get("top_artists") or {}).get(time_range) or []
    raw_tracks = (snapshot.get("top_tracks") or {}).get(time_range) or []

    long_artist_ranks = {
        a["id"]: idx
        for idx, a in enumerate((snapshot.get("top_artists") or {}).get("long_term") or [], 1)
        if a.get("id")
    }
    short_artist_ranks = {
        a["id"]: idx
        for idx, a in enumerate((snapshot.get("top_artists") or {}).get("short_term") or [], 1)
        if a.get("id")
    }
    long_track_ranks = {
        t["id"]: idx
        for idx, t in enumerate((snapshot.get("top_tracks") or {}).get("long_term") or [], 1)
        if t.get("id")
    }
    short_track_ranks = {
        t["id"]: idx
        for idx, t in enumerate((snapshot.get("top_tracks") or {}).get("short_term") or [], 1)
        if t.get("id")
    }

    # Collect normalized keys to join against local genre metadata & static export counts
    all_artist_keys: List[str] = []
    all_track_keys: List[str] = []
    all_album_keys: List[str] = []

    for a in raw_artists:
        ak = normalize_key(a.get("name"))
        if ak:
            all_artist_keys.append(ak)

    for t in raw_tracks:
        t_artists = t.get("artists") or []
        aname = t_artists[0].get("name") if t_artists else None
        ak = normalize_key(aname)
        tk_name = normalize_key(t.get("name"))
        alb_name = normalize_key((t.get("album") or {}).get("name"))
        if ak:
            all_artist_keys.append(ak)
        if ak and tk_name:
            all_track_keys.append(f"{ak}:::{tk_name}")
        if ak and alb_name:
            all_album_keys.append(f"{ak}:::{alb_name}")

    local_meta = _load_local_artist_genres(all_artist_keys)
    static_artist_counts, static_track_counts, static_album_counts = _load_static_counts(
        dataset_id, all_artist_keys, all_track_keys, all_album_keys
    )
    overrides = load_overrides()

    # Also build quick lookup from Spotify top artists (all windows) for artist genres
    sp_artist_genres_by_key: Dict[str, List[str]] = {}
    for tr in VALID_TIME_RANGES:
        for a in (snapshot.get("top_artists") or {}).get(tr) or []:
            ak = normalize_key(a.get("name"))
            if ak and a.get("genres"):
                sp_artist_genres_by_key.setdefault(ak, list(a["genres"]))

    # Backfill global artist popularity ephemerally on the fly via Deezer (in-memory TTL only, zero SQLite writes)
    # Falls back to Open Catalog ListenBrainz only if Deezer is completely unreachable.
    artist_pairs_for_pop: List[Tuple[str, str]] = []
    for a in raw_artists:
        ak = normalize_key(a.get("name"))
        if ak and a.get("name") and not isinstance(a.get("popularity"), (int, float)):
            artist_pairs_for_pop.append((ak, str(a["name"])))
    for t in raw_tracks:
        t_artists = t.get("artists") or []
        aname = t_artists[0].get("name") if t_artists else None
        ak = normalize_key(aname)
        if ak and aname and not isinstance(t.get("popularity"), (int, float)):
            artist_pairs_for_pop.append((ak, str(aname)))

    fallback_pops: Dict[str, int] = {}
    used_deezer_pop = False
    if artist_pairs_for_pop:
        fallback_pops = resolve_ephemeral_deezer_popularity(artist_pairs_for_pop, max_lookups=60)
        if fallback_pops:
            used_deezer_pop = True
        else:
            fallback_pops = ensure_artists_popularity(artist_pairs_for_pop, max_lookups=25)

    # ── Top Artists ──────────────────────────────────────────────────────────
    artists_out: List[Dict[str, Any]] = []
    weighted_artists_for_uniq: List[Dict[str, Any]] = []
    genre_weights: Dict[str, float] = defaultdict(float)
    genre_artist_counts: Dict[str, int] = defaultdict(int)
    artist_pops: List[int] = []
    new_discoveries = 0

    total_artists = max(len(raw_artists), 1)
    for idx, a in enumerate(raw_artists, 1):
        name = a.get("name") or "Unknown Artist"
        ak = normalize_key(name)
        sp_genres = list(a.get("genres") or [])
        primary_genre, broad_genres, raw_genres = _resolve_artist_genres(
            ak, sp_genres, local_meta, overrides
        )
        raw_pop = a.get("popularity")
        pop: Optional[int] = int(raw_pop) if isinstance(raw_pop, (int, float)) else fallback_pops.get(ak or "")
        if pop is not None:
            artist_pops.append(pop)

        # Rank weight: #1 gets highest weight down to #50
        weight = float(total_artists - idx + 1)
        if primary_genre != "Unclassified":
            genre_weights[primary_genre] += weight
            genre_artist_counts[primary_genre] += 1

        static_plays = static_artist_counts.get(ak or "", 0)
        if dataset_id and static_plays == 0:
            new_discoveries += 1

        img_url = (
            _pick_image(a.get("images"))
            or (local_meta.get(ak or "") or {}).get("image_url")
            or build_artwork_url("artist", name)
        )
        weighted_artists_for_uniq.append({
            "artist_key": ak,
            "name": name,
            "weight": weight,
            "popularity": pop,
            "primary_genre": primary_genre,
            "image_url": img_url,
            "plays": static_plays or None,
            "rank": idx,
        })

        trend_info = _compute_trend(
            time_range, idx, a.get("id") or "", long_artist_ranks, short_artist_ranks
        )
        artists_out.append({
            "rank": idx,
            "id": a.get("id") or f"artist-{idx}",
            "name": name,
            "subtitle": ", ".join(raw_genres[:3]) if raw_genres else (primary_genre if primary_genre != "Unclassified" else ""),
            "image_url": img_url,
            "primary_genre": primary_genre,
            "broad_genres": broad_genres,
            "raw_genres": raw_genres[:6],
            "popularity": int(pop) if isinstance(pop, (int, float)) else None,
            "followers": ((a.get("followers") or {}).get("total")),
            "spotify_url": (a.get("external_urls") or {}).get("spotify"),
            "entity_key": ak,
            "in_static_dataset": static_plays > 0,
            "static_plays": static_plays,
            **trend_info,
        })

    # ── Top Tracks & Derived Top Albums ──────────────────────────────────────
    tracks_out: List[Dict[str, Any]] = []
    track_pops: List[int] = []
    release_years: List[int] = []
    decade_counts: Dict[str, int] = defaultdict(int)

    album_agg: Dict[str, Dict[str, Any]] = {}
    total_tracks = max(len(raw_tracks), 1)

    for idx, t in enumerate(raw_tracks, 1):
        name = t.get("name") or "Unknown Track"
        t_artists = t.get("artists") or []
        primary_artist = t_artists[0].get("name") if t_artists else "Unknown Artist"
        all_artist_names = ", ".join(x.get("name") or "" for x in t_artists if x.get("name"))
        album = t.get("album") or {}
        album_name = album.get("name") or "Unknown Album"
        album_id = album.get("id") or f"{normalize_key(primary_artist)}:::{normalize_key(album_name)}"
        img_url = _pick_image(album.get("images"))
        rel_year = _extract_release_year(album.get("release_date"))
        if rel_year:
            release_years.append(rel_year)
            decade_counts[f"{(rel_year // 10) * 10}s"] += 1

        ak = normalize_key(primary_artist)
        tk_name = normalize_key(name)
        alb_norm = normalize_key(album_name)
        track_key = f"{ak}:::{tk_name}" if ak and tk_name else None
        album_key = f"{ak}:::{alb_norm}" if ak and alb_norm else None

        raw_tpop = t.get("popularity")
        pop: Optional[int] = int(raw_tpop) if isinstance(raw_tpop, (int, float)) else fallback_pops.get(ak or "")
        if pop is not None:
            track_pops.append(pop)

        primary_genre, _, raw_genres = _resolve_artist_genres(
            ak, sp_artist_genres_by_key.get(ak or "", []), local_meta, overrides
        )
        static_plays = static_track_counts.get(track_key or "", 0)

        trend_info = _compute_trend(
            time_range, idx, t.get("id") or "", long_track_ranks, short_track_ranks
        )
        tracks_out.append({
            "rank": idx,
            "id": t.get("id") or f"track-{idx}",
            "name": name,
            "subtitle": all_artist_names or primary_artist,
            "album_name": album_name,
            "image_url": img_url,
            "primary_genre": primary_genre,
            "raw_genres": raw_genres[:4],
            "popularity": int(pop) if isinstance(pop, (int, float)) else None,
            "duration_ms": t.get("duration_ms"),
            "release_year": rel_year,
            "spotify_url": (t.get("external_urls") or {}).get("spotify"),
            "entity_key": track_key,
            "in_static_dataset": static_plays > 0,
            "static_plays": static_plays,
            **trend_info,
        })

        # Aggregate derived top albums from top tracks
        weight = float(total_tracks - idx + 1)
        if album_id not in album_agg:
            album_agg[album_id] = {
                "id": album_id,
                "name": album_name,
                "subtitle": primary_artist,
                "image_url": img_url,
                "primary_genre": primary_genre,
                "release_year": rel_year,
                "score": 0.0,
                "track_count": 0,
                "best_track_rank": idx,
                "pops": [],
                "spotify_url": (album.get("external_urls") or {}).get("spotify"),
                "entity_key": album_key,
                "static_plays": static_album_counts.get(album_key or "", 0),
            }
        entry = album_agg[album_id]
        entry["score"] += weight
        entry["track_count"] += 1
        entry["best_track_rank"] = min(entry["best_track_rank"], idx)
        if isinstance(pop, (int, float)):
            entry["pops"].append(int(pop))

    albums_sorted = sorted(
        album_agg.values(),
        key=lambda x: (-x["score"], -x["track_count"], x["best_track_rank"]),
    )[:30]
    albums_out: List[Dict[str, Any]] = []
    for idx, alb in enumerate(albums_sorted, 1):
        avg_alb_pop = round(sum(alb["pops"]) / len(alb["pops"])) if alb["pops"] else None
        albums_out.append({
            "rank": idx,
            "id": alb["id"],
            "name": alb["name"],
            "subtitle": alb["subtitle"],
            "image_url": alb["image_url"],
            "primary_genre": alb["primary_genre"],
            "release_year": alb["release_year"],
            "track_count": alb["track_count"],
            "best_track_rank": alb["best_track_rank"],
            "score": round(alb["score"], 1),
            "popularity": avg_alb_pop,
            "spotify_url": alb["spotify_url"],
            "entity_key": alb["entity_key"],
            "in_static_dataset": alb["static_plays"] > 0,
            "static_plays": alb["static_plays"],
        })

    # ── Broad Genre Distribution (Rank-Weighted) ─────────────────────────────
    # If artists had no genres yet, fall back to track-artist genres
    if not genre_weights:
        for idx, t in enumerate(tracks_out, 1):
            g = t["primary_genre"]
            if g != "Unclassified":
                genre_weights[g] += float(total_tracks - idx + 1)
                genre_artist_counts[g] += 1

    total_genre_weight = sum(genre_weights.values()) or 1.0
    broad_genres_out = [
        {
            "genre": g,
            "score": round(w, 1),
            "share": round((w / total_genre_weight) * 100, 1),
            "artists": genre_artist_counts[g],
        }
        for g, w in sorted(genre_weights.items(), key=lambda kv: -kv[1])[:12]
    ]

    # ── Popularity & Uniqueness Profile (75% Obscurity + 25% Genre Diversity) ──
    uniqueness_profile = compute_uniqueness_profile(
        weighted_artists_for_uniq,
        list(genre_weights.values()),
    )
    avg_popularity = uniqueness_profile["avg_popularity"]
    uniqueness_score = uniqueness_profile["uniqueness_score"]

    buckets = [
        ("0–20 Underground", 0, 20),
        ("21–40 Niche", 21, 40),
        ("41–60 Indie", 41, 60),
        ("61–80 Popular", 61, 80),
        ("81–100 Mainstream", 81, 100),
    ]
    popularity_buckets = []
    for label, lo, hi in buckets:
        t_cnt = sum(1 for p in track_pops if lo <= p <= hi)
        a_cnt = sum(1 for p in artist_pops if lo <= p <= hi)
        popularity_buckets.append({
            "bucket": label,
            "tracks": t_cnt,
            "artists": a_cnt,
        })

    # ── Release Decades ──────────────────────────────────────────────────────
    decades_out = [
        {"decade": dec, "tracks": cnt}
        for dec, cnt in sorted(decade_counts.items(), key=lambda kv: kv[0])
    ]
    median_year = int(median(release_years)) if release_years else None
    avg_year = round(sum(release_years) / len(release_years)) if release_years else None

    # ── Recently Played Feed (from locally archived history) ─────────────────
    with db_session() as conn:
        recent_rows = conn.execute(
            """
            SELECT played_at, played_at_epoch, track_id, track_name, artist_name,
                   album_name, album_image_url, duration_ms, popularity, track_url, artist_key
            FROM spotify_recent_plays
            WHERE spotify_user_id = ?
            ORDER BY played_at_epoch DESC
            LIMIT 40
            """,
            (spotify_user_id,),
        ).fetchall()
        total_archived_row = conn.execute(
            "SELECT COUNT(*) AS cnt FROM spotify_recent_plays WHERE spotify_user_id = ?",
            (spotify_user_id,),
        ).fetchone()

    total_archived_plays = int(total_archived_row["cnt"]) if total_archived_row else 0
    recently_played_out = [
        {
            "played_at": r["played_at"],
            "played_at_epoch": r["played_at_epoch"],
            "track_id": r["track_id"],
            "track_name": r["track_name"],
            "artist_name": r["artist_name"],
            "album_name": r["album_name"],
            "album_image_url": r["album_image_url"],
            "duration_ms": r["duration_ms"],
            "popularity": r["popularity"],
            "track_url": r["track_url"],
            "artist_key": r["artist_key"],
        }
        for r in recent_rows
    ]

    tagged_artists = sum(1 for a in artists_out if a["primary_genre"] != "Unclassified")
    top_genre = broad_genres_out[0] if broad_genres_out else None

    return {
        "connected": True,
        "time_range": time_range,
        "time_range_label": TIME_RANGE_LABELS[time_range],
        "fetched_at": datetime.fromtimestamp(fetched_at, tz=timezone.utc).isoformat(),
        "from_cache": from_cache,
        "warnings": snapshot.get("warnings") or [],
        "account": {
            "spotify_user_id": spotify_user_id,
            "display_name": account.get("display_name") or spotify_user_id,
            "avatar_url": account.get("avatar_url"),
        },
        "kpis": {
            "top_artists_count": len(artists_out),
            "top_tracks_count": len(tracks_out),
            "top_albums_count": len(albums_out),
            "top_genre": top_genre["genre"] if top_genre else None,
            "top_genre_share": top_genre["share"] if top_genre else 0.0,
            "tagged_artists_count": tagged_artists,
            "avg_popularity": avg_popularity,
            "uniqueness_score": uniqueness_score,
            "uniqueness_label": uniqueness_profile["uniqueness_label"],
            "obscurity_score": uniqueness_profile["obscurity_score"],
            "genre_diversity_score": uniqueness_profile["genre_diversity_score"],
            "popularity_source": (
                "spotify"
                if any(isinstance(a.get("popularity"), (int, float)) for a in raw_artists)
                else ("deezer" if used_deezer_pop else ("listenbrainz" if avg_popularity is not None else None))
            ),
            "new_discoveries_count": new_discoveries,
            "median_release_year": median_year,
            "avg_release_year": avg_year,
            "decades_count": len(decades_out),
            "recent_plays_archived": total_archived_plays,
        },
        "uniqueness": uniqueness_profile,
        "broad_genres": broad_genres_out,
        "decades": decades_out,
        "popularity_buckets": popularity_buckets,
        "top_artists": artists_out,
        "top_tracks": tracks_out,
        "top_albums": albums_out,
        "recently_played": recently_played_out,
    }


def _collect_all_artist_keys(snapshot: Dict[str, Any]) -> Tuple[List[str], Dict[str, List[str]]]:
    keys: List[str] = []
    sp_genres_by_key: Dict[str, List[str]] = {}
    for tr in VALID_TIME_RANGES:
        for a in (snapshot.get("top_artists") or {}).get(tr) or []:
            ak = normalize_key(a.get("name"))
            if ak:
                keys.append(ak)
                if a.get("genres"):
                    sp_genres_by_key.setdefault(ak, list(a["genres"]))
        for t in (snapshot.get("top_tracks") or {}).get(tr) or []:
            t_artists = t.get("artists") or []
            aname = t_artists[0].get("name") if t_artists else None
            ak = normalize_key(aname)
            if ak:
                keys.append(ak)
    return keys, sp_genres_by_key


def _cosine_counter(c1: Dict[str, float], c2: Dict[str, float]) -> float:
    if not c1 or not c2:
        return 0.0
    common = set(c1.keys()) & set(c2.keys())
    if not common:
        return 0.0
    dot = sum(c1[k] * c2[k] for k in common)
    n1 = math.sqrt(sum(v * v for v in c1.values()))
    n2 = math.sqrt(sum(v * v for v in c2.values()))
    if n1 <= 0 or n2 <= 0:
        return 0.0
    return dot / (n1 * n2)


def get_live_genre_timeline(
    level: str = "broad",
    parent_genre: Optional[str] = None,
    top_n: int = 10,
    value_mode: str = "share",
    include_unclassified: bool = False,
    refresh: bool = False,
) -> Dict[str, Any]:
    account = _get_active_account_row()
    if not account:
        return {"connected": False}

    spotify_user_id = account["spotify_user_id"]
    snapshot, fetched_at, from_cache = _fetch_raw_snapshot(spotify_user_id, refresh=refresh)

    all_keys, sp_genres_by_key = _collect_all_artist_keys(snapshot)
    local_meta = _load_local_artist_genres(all_keys)
    overrides = load_overrides()

    periods = [
        ("long_term", "Last 12 Months"),
        ("medium_term", "Last 6 Months"),
        ("short_term", "Last 4 Weeks"),
    ]

    period_scores: Dict[str, Dict[str, float]] = {}
    period_totals: Dict[str, float] = {}
    total_artist_slots = 0
    classified_slots = 0
    genre_total_score: Dict[str, float] = defaultdict(float)
    genre_artist_sets: Dict[str, set] = defaultdict(set)

    for tr, period_label in periods:
        raw_artists = (snapshot.get("top_artists") or {}).get(tr) or []
        p_scores: Dict[str, float] = defaultdict(float)
        p_total = 0.0
        n_items = max(len(raw_artists), 1)

        for idx, a in enumerate(raw_artists, 1):
            name = a.get("name") or ""
            ak = normalize_key(name)
            sp_g = list(a.get("genres") or [])
            primary, broads, raws = _resolve_artist_genres(ak, sp_g, local_meta, overrides)
            weight = float(n_items - idx + 1)
            total_artist_slots += 1

            is_classified = primary != "Unclassified"
            if is_classified:
                classified_slots += 1

            if level == "broad":
                if not is_classified:
                    if include_unclassified:
                        p_scores["Unclassified"] += weight
                        genre_total_score["Unclassified"] += weight
                        p_total += weight
                else:
                    p_scores[primary] += weight
                    genre_total_score[primary] += weight
                    if ak:
                        genre_artist_sets[primary].add(ak)
                    p_total += weight
            else:
                if parent_genre:
                    if primary != parent_genre and parent_genre not in broads:
                        continue
                    matching_raws = [tag for tag in raws if map_tag_to_broad(tag, overrides) == parent_genre]
                    if not matching_raws:
                        continue
                    tags = matching_raws[:2]
                else:
                    tags = raws[:2] if raws else ([primary] if is_classified else [])
                    if not tags:
                        if include_unclassified:
                            p_scores["Unclassified"] += weight
                            genre_total_score["Unclassified"] += weight
                            p_total += weight
                        continue
                split_w = weight / len(tags)
                for tag in tags:
                    p_scores[tag] += split_w
                    genre_total_score[tag] += split_w
                    if ak:
                        genre_artist_sets[tag].add(ak)
                p_total += weight

        period_scores[period_label] = dict(p_scores)
        period_totals[period_label] = p_total

    # Choose top_n genres by total score across the 3 windows
    sorted_genres = sorted(genre_total_score.items(), key=lambda kv: -kv[1])
    top_genres = [g for g, _ in sorted_genres[:top_n]]
    has_other = len(sorted_genres) > top_n
    series = list(top_genres) + (["Other"] if has_other else [])

    # Build timeline rows (chronological: 12m -> 6m -> 4w)
    timeline: List[Dict[str, Any]] = []
    period_shares_by_genre: Dict[str, Dict[str, float]] = defaultdict(dict)

    for _, period_label in periods:
        p_map = period_scores.get(period_label) or {}
        p_tot = period_totals.get(period_label) or 0.0
        row: Dict[str, Any] = {"period": period_label}
        other_val = 0.0

        for g, val in p_map.items():
            if g not in top_genres:
                other_val += val

        for g in top_genres:
            raw_v = p_map.get(g, 0.0)
            share_pct = round((raw_v / p_tot) * 100, 1) if p_tot > 0 else 0.0
            period_shares_by_genre[g][period_label] = share_pct
            row[g] = share_pct if value_mode == "share" else round(raw_v, 1)

        if has_other:
            other_pct = round((other_val / p_tot) * 100, 1) if p_tot > 0 else 0.0
            period_shares_by_genre["Other"][period_label] = other_pct
            row["Other"] = other_pct if value_mode == "share" else round(other_val, 1)

        timeline.append(row)

    grand_total = sum(genre_total_score.values()) or 1.0
    summary = []
    for g in series:
        val = (
            sum(v for k, v in genre_total_score.items() if k not in top_genres)
            if g == "Other"
            else genre_total_score.get(g, 0.0)
        )
        s12 = period_shares_by_genre[g].get("Last 12 Months", 0.0)
        s6 = period_shares_by_genre[g].get("Last 6 Months", 0.0)
        s4 = period_shares_by_genre[g].get("Last 4 Weeks", 0.0)
        summary.append({
            "genre": g,
            "value": round(val, 1),
            "share": round((val / grand_total) * 100, 1),
            "share_12m": s12,
            "share_6m": s6,
            "share_4w": s4,
            "delta_4w_vs_12m": round(s4 - s12, 1),
            "artists": len(genre_artist_sets.get(g, set())),
        })

    # Identify top rising "Genre of the Moment"
    rising = sorted(
        [s for s in summary if s["genre"] not in ("Other", "Unclassified")],
        key=lambda s: (-s["delta_4w_vs_12m"], -s["share_4w"]),
    )
    moment_genre = rising[0] if rising else None

    return {
        "connected": True,
        "fetched_at": datetime.fromtimestamp(fetched_at, tz=timezone.utc).isoformat(),
        "from_cache": from_cache,
        "account": {
            "spotify_user_id": spotify_user_id,
            "display_name": account.get("display_name") or spotify_user_id,
        },
        "level": level,
        "parent_genre": parent_genre,
        "value_mode": value_mode,
        "series": series,
        "timeline": timeline,
        "summary": summary,
        "genre_of_the_moment": moment_genre,
        "coverage": {
            "classified_slots": classified_slots,
            "total_slots": total_artist_slots,
            "ratio": round(classified_slots / total_artist_slots, 3) if total_artist_slots > 0 else 0.0,
        },
        "warnings": snapshot.get("warnings") or [],
    }


def get_live_graph(
    node_type: str = "artist",
    edge_mode: str = "genre",
    top_n: int = 65,
    min_edge_weight: float = 0.14,
    session_gap_minutes: int = 30,
    max_edges_per_node: int = 6,
    refresh: bool = False,
) -> Dict[str, Any]:
    account = _get_active_account_row()
    if not account:
        return {"connected": False}

    spotify_user_id = account["spotify_user_id"]
    snapshot, fetched_at, from_cache = _fetch_raw_snapshot(spotify_user_id, refresh=refresh)

    all_keys, sp_genres_by_key = _collect_all_artist_keys(snapshot)
    local_meta = _load_local_artist_genres(all_keys)
    overrides = load_overrides()

    # Load locally archived recent plays for session co-listening edges
    with db_session() as conn:
        recent_rows = conn.execute(
            """
            SELECT played_at_epoch, track_id, track_name, artist_name, artist_key
            FROM spotify_recent_plays
            WHERE spotify_user_id = ?
            ORDER BY played_at_epoch ASC
            """,
            (spotify_user_id,),
        ).fetchall()

    window_weights = {"long_term": 1.0, "medium_term": 0.85, "short_term": 0.75}
    node_scores: Dict[str, float] = defaultdict(float)
    node_window_vec: Dict[str, Dict[str, float]] = defaultdict(lambda: {"12m": 0.0, "6m": 0.0, "4w": 0.0})
    node_meta: Dict[str, Dict[str, Any]] = {}
    node_tags: Dict[str, Dict[str, float]] = defaultdict(lambda: defaultdict(float))
    genre_artist_sets: Dict[str, set] = defaultdict(set)

    tr_key_map = {"long_term": "12m", "medium_term": "6m", "short_term": "4w"}

    if node_type == "artist":
        for tr in VALID_TIME_RANGES:
            items = (snapshot.get("top_artists") or {}).get(tr) or []
            n = max(len(items), 1)
            wk = tr_key_map[tr]
            for idx, a in enumerate(items, 1):
                name = a.get("name") or "Unknown Artist"
                ak = normalize_key(name)
                if not ak:
                    continue
                rank_w = float(n - idx + 1)
                node_scores[ak] += rank_w * window_weights[tr]
                node_window_vec[ak][wk] = rank_w

                if ak not in node_meta:
                    primary, broads, raws = _resolve_artist_genres(
                        ak, list(a.get("genres") or []), local_meta, overrides
                    )
                    node_meta[ak] = {
                        "label": name,
                        "sublabel": primary if primary != "Unclassified" else "Live Spotify Artist",
                        "primary_genre": primary,
                        "genres": raws[:6],
                        "image_url": _pick_image(a.get("images"))
                        or (local_meta.get(ak) or {}).get("image_url")
                        or build_artwork_url("artist", name),
                        "peak_window": wk,
                        "best_rank_w": rank_w,
                    }
                    for tag in raws[:8]:
                        node_tags[ak][f"raw:{tag}"] = 1.0
                    for bg in broads:
                        node_tags[ak][f"broad:{bg}"] = 0.65
                    if primary != "Unclassified":
                        node_tags[ak][f"broad:{primary}"] = 0.75
                else:
                    if rank_w > node_meta[ak]["best_rank_w"]:
                        node_meta[ak]["best_rank_w"] = rank_w
                        node_meta[ak]["peak_window"] = wk

    elif node_type == "track":
        for tr in VALID_TIME_RANGES:
            items = (snapshot.get("top_tracks") or {}).get(tr) or []
            n = max(len(items), 1)
            wk = tr_key_map[tr]
            for idx, t in enumerate(items, 1):
                tname = t.get("name") or "Unknown Track"
                t_artists = t.get("artists") or []
                aname = t_artists[0].get("name") if t_artists else "Unknown Artist"
                ak = normalize_key(aname)
                tnorm = normalize_key(tname)
                if not ak or not tnorm:
                    continue
                tk = f"{ak}:::{tnorm}"
                rank_w = float(n - idx + 1)
                node_scores[tk] += rank_w * window_weights[tr]
                node_window_vec[tk][wk] = rank_w

                if tk not in node_meta:
                    primary, broads, raws = _resolve_artist_genres(
                        ak, sp_genres_by_key.get(ak, []), local_meta, overrides
                    )
                    album = t.get("album") or {}
                    rel_year = _extract_release_year(album.get("release_date"))
                    node_meta[tk] = {
                        "label": tname,
                        "sublabel": aname,
                        "primary_genre": primary,
                        "genres": raws[:5],
                        "image_url": _pick_image(album.get("images")),
                        "peak_window": wk,
                        "best_rank_w": rank_w,
                        "artist_key": ak,
                        "release_year": rel_year,
                    }
                    node_tags[tk][f"artist:{ak}"] = 1.4
                    for tag in raws[:6]:
                        node_tags[tk][f"raw:{tag}"] = 0.85
                    if primary != "Unclassified":
                        node_tags[tk][f"broad:{primary}"] = 0.6
                else:
                    if rank_w > node_meta[tk]["best_rank_w"]:
                        node_meta[tk]["best_rank_w"] = rank_w
                        node_meta[tk]["peak_window"] = wk

    else:  # node_type == "genre"
        genre_artist_scores: Dict[str, Counter] = defaultdict(Counter)
        artist_img_map: Dict[str, Optional[str]] = {}
        for tr in VALID_TIME_RANGES:
            items = (snapshot.get("top_artists") or {}).get(tr) or []
            n = max(len(items), 1)
            wk = tr_key_map[tr]
            for idx, a in enumerate(items, 1):
                ak = normalize_key(a.get("name"))
                if not ak:
                    continue
                if ak not in artist_img_map or not artist_img_map[ak]:
                    artist_img_map[ak] = (
                        _pick_image(a.get("images"))
                        or (local_meta.get(ak) or {}).get("image_url")
                        or build_artwork_url("artist", a.get("name"))
                    )
                primary, broads, raws = _resolve_artist_genres(
                    ak, list(a.get("genres") or []), local_meta, overrides
                )
                g_list = raws[:3] if raws else ([primary] if primary != "Unclassified" else [])
                rank_w = float(n - idx + 1)
                for g in g_list:
                    score_inc = (rank_w * window_weights[tr]) / max(len(g_list), 1)
                    node_scores[g] += score_inc
                    node_window_vec[g][wk] += rank_w / max(len(g_list), 1)
                    genre_artist_sets[g].add(ak)
                    genre_artist_scores[g][ak] += score_inc
                    if g not in node_meta:
                        node_meta[g] = {
                            "label": g,
                            "sublabel": primary if primary != "Unclassified" else "Genre",
                            "primary_genre": primary if primary != "Unclassified" else g,
                            "genres": [g],
                            "image_url": None,
                            "image_urls": [],
                            "peak_window": wk,
                            "best_rank_w": rank_w,
                        }

        for g, meta in node_meta.items():
            imgs: List[str] = []
            for ak, _sc in genre_artist_scores[g].most_common(12):
                url = artist_img_map.get(ak)
                if url and url not in imgs:
                    imgs.append(url)
                    if len(imgs) >= 4:
                        break
            meta["image_urls"] = imgs
            meta["image_url"] = imgs[0] if imgs else None

    # Select top_n nodes
    ranked_ids = [
        nid
        for nid, _ in sorted(node_scores.items(), key=lambda kv: -kv[1])[:top_n]
    ]
    selected_set = set(ranked_ids)

    # Build candidate edges
    raw_edges: List[Tuple[str, str, float, int, str]] = []

    if edge_mode == "session":
        # Co-listening from locally archived spotify_recent_plays
        gap_sec = session_gap_minutes * 60
        seq: List[Tuple[int, str]] = []
        for r in recent_rows:
            ep = int(r["played_at_epoch"])
            ak = r["artist_key"] or normalize_key(r["artist_name"])
            if node_type == "artist" and ak in selected_set:
                seq.append((ep, ak))
            elif node_type == "track":
                tk = f"{ak}:::{normalize_key(r['track_name'])}" if ak and normalize_key(r["track_name"]) else None
                if tk in selected_set:
                    seq.append((ep, tk))
            elif node_type == "genre" and ak:
                # Map recent artist to its genre nodes
                primary, _, raws = _resolve_artist_genres(ak, sp_genres_by_key.get(ak, []), local_meta, overrides)
                g_list = raws[:2] if raws else ([primary] if primary != "Unclassified" else [])
                for g in g_list:
                    if g in selected_set:
                        seq.append((ep, g))

        pair_counts: Counter = Counter()
        node_seq_counts: Counter = Counter()
        for i, (ep_i, nid_i) in enumerate(seq):
            node_seq_counts[nid_i] += 1
            for j in range(i + 1, min(i + 5, len(seq))):
                ep_j, nid_j = seq[j]
                if ep_j - ep_i > gap_sec:
                    break
                if nid_i == nid_j:
                    continue
                pair = (nid_i, nid_j) if nid_i < nid_j else (nid_j, nid_i)
                pair_counts[pair] += 1

        for (u, v), cnt in pair_counts.items():
            denom = math.sqrt(max(1, node_seq_counts[u]) * max(1, node_seq_counts[v]))
            w = min(1.0, cnt / denom)
            if w >= min_edge_weight:
                raw_edges.append((u, v, round(w, 3), cnt, f"Co-played {cnt}x in recent sessions"))

    elif edge_mode == "era":
        # Co-presence across 12m / 6m / 4w momentum windows
        for i in range(len(ranked_ids)):
            u = ranked_ids[i]
            vu = node_window_vec[u]
            for j in range(i + 1, len(ranked_ids)):
                v = ranked_ids[j]
                vv = node_window_vec[v]
                # Require overlap in at least 2 windows or strong shared peak
                sim = _cosine_counter(vu, vv)
                # Modulate slightly with shared genre/decade so graph forms meaningful islands instead of a single hairball
                tag_sim = _cosine_counter(node_tags.get(u, {}), node_tags.get(v, {})) if node_type != "genre" else 0.0
                if node_type == "genre":
                    s1, s2 = genre_artist_sets.get(u, set()), genre_artist_sets.get(v, set())
                    tag_sim = len(s1 & s2) / math.sqrt(max(1, len(s1) * len(s2))) if s1 and s2 else 0.0
                w = round(0.55 * sim + 0.45 * tag_sim, 3)
                if sim >= 0.72 and w >= min_edge_weight:
                    raw_edges.append((u, v, w, int(round(sim * 100)), f"Window momentum match ({int(round(sim * 100))}%)"))

    else:  # edge_mode == "genre"
        for i in range(len(ranked_ids)):
            u = ranked_ids[i]
            for j in range(i + 1, len(ranked_ids)):
                v = ranked_ids[j]
                if node_type == "genre":
                    s1, s2 = genre_artist_sets.get(u, set()), genre_artist_sets.get(v, set())
                    shared = len(s1 & s2)
                    if shared == 0:
                        continue
                    w = round(shared / math.sqrt(max(1, len(s1) * len(s2))), 3)
                    if w >= min_edge_weight:
                        raw_edges.append((u, v, w, shared, f"{shared} shared artist{'s' if shared != 1 else ''}"))
                else:
                    sim = _cosine_counter(node_tags.get(u, {}), node_tags.get(v, {}))
                    if sim >= min_edge_weight:
                        shared_tags = [
                            k.split(":", 1)[1]
                            for k in (set(node_tags[u].keys()) & set(node_tags[v].keys()))
                            if k.startswith("raw:")
                        ]
                        ctx = (
                            f"Shared: {', '.join(shared_tags[:3])}"
                            if shared_tags
                            else f"Shared genre ({node_meta[u]['primary_genre']})"
                        )
                        raw_edges.append((u, v, round(sim, 3), max(1, len(shared_tags)), ctx))

    # Keep top max_edges_per_node per node
    raw_edges.sort(key=lambda x: -x[2])
    deg: Counter = Counter()
    final_edges: List[Dict[str, Any]] = []
    for u, v, w, cnt, ctx in raw_edges:
        if deg[u] >= max_edges_per_node or deg[v] >= max_edges_per_node:
            continue
        deg[u] += 1
        deg[v] += 1
        final_edges.append({
            "source": u,
            "target": v,
            "weight": w,
            "raw_count": cnt,
            "context": ctx,
        })

    comm_map = _label_propagation_communities(ranked_ids, final_edges)
    cur_year = datetime.now(timezone.utc).year

    nodes_out: List[Dict[str, Any]] = []
    comm_members: Dict[int, List[Tuple[str, float, Optional[str]]]] = defaultdict(list)

    for nid in ranked_ids:
        meta = node_meta[nid]
        sc = round(node_scores[nid], 1)
        cid = comm_map.get(nid, 0)
        comm_members[cid].append((meta["label"], sc, meta.get("primary_genre")))
        nodes_out.append({
            "id": nid,
            "label": meta["label"],
            "sublabel": meta["sublabel"],
            "plays": max(1, int(round(sc))),
            "hours": round(sc / 10.0, 1),
            "primary_genre": meta["primary_genre"],
            "genres": meta["genres"],
            "community": cid,
            "degree": deg[nid],
            "first_year": cur_year - 1,
            "last_year": cur_year,
            "peak_month": meta.get("peak_window") or "12m",
            "image_url": meta.get("image_url"),
            "image_urls": meta.get("image_urls") or ([meta["image_url"]] if meta.get("image_url") else []),
        })

    communities_out = []
    for cid, members in sorted(comm_members.items(), key=lambda kv: -len(kv[1])):
        communities_out.append(format_community_summary(cid, members, node_type))

    needs_genres = (
        edge_mode == "genre"
        and len(final_edges) == 0
        and len(nodes_out) > 0
    )

    return {
        "connected": True,
        "fetched_at": datetime.fromtimestamp(fetched_at, tz=timezone.utc).isoformat(),
        "from_cache": from_cache,
        "recent_plays_count": len(recent_rows),
        "node_type": node_type,
        "edge_mode": edge_mode,
        "nodes": nodes_out,
        "edges": final_edges,
        "communities": communities_out,
        "available_years": [],
        "stats": {
            "node_count": len(nodes_out),
            "edge_count": len(final_edges),
            "community_count": len(communities_out),
            "needs_genre_enrichment": needs_genres,
        },
        "warnings": snapshot.get("warnings") or [],
    }


def get_live_habits(
    dataset_id: Optional[int] = None,
    refresh: bool = False,
) -> Dict[str, Any]:
    account = _get_active_account_row()
    if not account:
        return {"connected": False}

    spotify_user_id = account["spotify_user_id"]
    snapshot, fetched_at, from_cache = _fetch_raw_snapshot(spotify_user_id, refresh=refresh)

    all_keys, sp_genres_by_key = _collect_all_artist_keys(snapshot)
    local_meta = _load_local_artist_genres(all_keys)
    static_artist_counts, _, _ = _load_static_counts(dataset_id, all_keys, [], [])
    overrides = load_overrides()

    # 1. Circadian Heatmap & Sessions from locally archived spotify_recent_plays
    with db_session() as conn:
        recent_rows = conn.execute(
            """
            SELECT played_at, played_at_epoch, track_id, track_name, artist_name, duration_ms
            FROM spotify_recent_plays
            WHERE spotify_user_id = ?
            ORDER BY played_at_epoch ASC
            """,
            (spotify_user_id,),
        ).fetchall()

    heatmap_plays: Counter = Counter()
    heatmap_ms: Dict[Tuple[int, int], int] = defaultdict(int)
    day_stats: Dict[str, Dict[str, Any]] = {}
    session_durations_min: List[float] = []

    cur_sess_start: Optional[int] = None
    cur_sess_last: Optional[int] = None
    cur_sess_ms = 0

    for r in recent_rows:
        ep = int(r["played_at_epoch"])
        dur = int(r["duration_ms"] or 180000)
        parsed = parse_timestamp(r["played_at"])
        if parsed:
            _, _, _, hr, dow = parsed
            heatmap_plays[(dow, hr)] += 1
            heatmap_ms[(dow, hr)] += dur
        day_str = str(r["played_at"])[:10]
        if day_str not in day_stats:
            day_stats[day_str] = {"day": day_str, "plays": 0, "ms": 0, "artists": set()}
        day_stats[day_str]["plays"] += 1
        day_stats[day_str]["ms"] += dur
        if r["artist_name"]:
            day_stats[day_str]["artists"].add(r["artist_name"])

        if cur_sess_last is None or (ep - cur_sess_last) > 1800:
            if cur_sess_start is not None:
                session_durations_min.append(max(1.0, cur_sess_ms / 60000.0))
            cur_sess_start = ep
            cur_sess_ms = dur
        else:
            cur_sess_ms += dur
        cur_sess_last = ep

    if cur_sess_start is not None:
        session_durations_min.append(max(1.0, cur_sess_ms / 60000.0))

    heatmap_out = [
        {
            "day": dow,
            "hour": hr,
            "plays": heatmap_plays[(dow, hr)],
            "hours": round(heatmap_ms[(dow, hr)] / 3600000.0, 2),
        }
        for dow in range(7)
        for hr in range(24)
        if heatmap_plays[(dow, hr)] > 0
    ]

    hist_buckets = [
        ("<15m", 0, 15),
        ("15–30m", 15, 30),
        ("30–60m", 30, 60),
        ("1–2h", 60, 120),
        ("2h+", 120, 100000),
    ]
    session_histogram = [
        {"bucket": lbl, "sessions": sum(1 for m in session_durations_min if lo <= m < hi)}
        for lbl, lo, hi in hist_buckets
    ]

    binge_days = sorted(
        [
            {
                "day": v["day"],
                "plays": v["plays"],
                "hours": round(v["ms"] / 3600000.0, 2),
                "unique_artists": len(v["artists"]),
            }
            for v in day_stats.values()
        ],
        key=lambda x: (-x["hours"], -x["plays"]),
    )[:7]

    # 2. Taste Turnover & Discovery across 12m / 6m / 4w
    lt_artists = (snapshot.get("top_artists") or {}).get("long_term") or []
    mt_artists = (snapshot.get("top_artists") or {}).get("medium_term") or []
    st_artists = (snapshot.get("top_artists") or {}).get("short_term") or []

    lt_ids = {a.get("id"): idx for idx, a in enumerate(lt_artists, 1) if a.get("id")}
    st_ids = {a.get("id"): idx for idx, a in enumerate(st_artists, 1) if a.get("id")}

    window_turnover = []
    for label, lst in [
        ("Last 12 Months", lt_artists),
        ("Last 6 Months", mt_artists),
        ("Last 4 Weeks", st_artists),
    ]:
        total = len(lst)
        new_vs_export = 0
        returning_export = 0
        new_vs_12m = 0
        core_12m = 0
        for a in lst:
            ak = normalize_key(a.get("name")) or ""
            if dataset_id and static_artist_counts.get(ak, 0) > 0:
                returning_export += 1
            else:
                new_vs_export += 1
            if a.get("id") in lt_ids:
                core_12m += 1
            else:
                new_vs_12m += 1
        window_turnover.append({
            "window": label,
            "total": total,
            "new_since_export": new_vs_export,
            "returning_from_export": returning_export,
            "new_vs_12m": new_vs_12m,
            "core_12m": core_12m,
        })

    # 3. Rising Obsessions (4w vs 12m) & Cooling-Off Staples (high in 12m, absent from 4w)
    rising_obsessions: List[Dict[str, Any]] = []
    for idx, a in enumerate(st_artists, 1):
        aid = a.get("id")
        lt_rank = lt_ids.get(aid)
        ak = normalize_key(a.get("name"))
        primary, _, _ = _resolve_artist_genres(ak, list(a.get("genres") or []), local_meta, overrides)
        artist_img = (
            _pick_image(a.get("images"))
            or (local_meta.get(ak or "") or {}).get("image_url")
            or build_artwork_url("artist", a.get("name"))
        )
        if lt_rank is None:
            rising_obsessions.append({
                "name": a.get("name") or "Unknown",
                "rank_4w": idx,
                "rank_12m": None,
                "delta": None,
                "status": "NEW",
                "primary_genre": primary,
                "image_url": artist_img,
                "entity_key": ak,
                "in_static_dataset": bool(dataset_id and static_artist_counts.get(ak or "", 0) > 0),
                "sort_score": 100 - idx,
            })
        elif lt_rank - idx >= 4:
            rising_obsessions.append({
                "name": a.get("name") or "Unknown",
                "rank_4w": idx,
                "rank_12m": lt_rank,
                "delta": lt_rank - idx,
                "status": f"+{lt_rank - idx}",
                "primary_genre": primary,
                "image_url": artist_img,
                "entity_key": ak,
                "in_static_dataset": bool(dataset_id and static_artist_counts.get(ak or "", 0) > 0),
                "sort_score": (lt_rank - idx) * 2 + (50 - idx) * 0.3,
            })
    rising_obsessions.sort(key=lambda x: -x["sort_score"])

    cooling_staples: List[Dict[str, Any]] = []
    for idx, a in enumerate(lt_artists, 1):
        aid = a.get("id")
        if aid not in st_ids:
            ak = normalize_key(a.get("name"))
            primary, _, _ = _resolve_artist_genres(ak, list(a.get("genres") or []), local_meta, overrides)
            cooling_staples.append({
                "name": a.get("name") or "Unknown",
                "rank_12m": idx,
                "primary_genre": primary,
                "image_url": _pick_image(a.get("images"))
                or (local_meta.get(ak or "") or {}).get("image_url")
                or build_artwork_url("artist", a.get("name")),
                "entity_key": ak,
                "in_static_dataset": bool(dataset_id and static_artist_counts.get(ak or "", 0) > 0),
                "static_plays": static_artist_counts.get(ak or "", 0),
            })

    # 4. Track Duration Habits across 12m Top 50 tracks
    lt_tracks = (snapshot.get("top_tracks") or {}).get("long_term") or []
    durations_sec = [
        int(t["duration_ms"]) / 1000.0
        for t in lt_tracks
        if isinstance(t.get("duration_ms"), (int, float)) and t["duration_ms"] > 0
    ]
    dur_buckets = [
        ("<2:30", 0, 150),
        ("2:30–3:30", 150, 210),
        ("3:30–4:30", 210, 270),
        ("4:30–6:00", 270, 360),
        ("6:00+", 360, 100000),
    ]
    duration_distribution = [
        {"bucket": lbl, "tracks": sum(1 for d in durations_sec if lo <= d < hi)}
        for lbl, lo, hi in dur_buckets
    ]
    avg_track_sec = round(sum(durations_sec) / len(durations_sec)) if durations_sec else None
    median_track_sec = round(median(durations_sec)) if durations_sec else None
    explicit_count = sum(1 for t in lt_tracks if t.get("explicit"))

    # 5. Recently Saved / Liked Library Activity
    saved_items = snapshot.get("saved_tracks") or []
    saved_by_month: Counter = Counter()
    recent_saved_out: List[Dict[str, Any]] = []
    for entry in saved_items:
        added_at = entry.get("added_at") or ""
        if len(added_at) >= 7:
            saved_by_month[added_at[:7]] += 1
        t = entry.get("track") or {}
        t_artists = t.get("artists") or []
        aname = ", ".join(x.get("name") or "" for x in t_artists if x.get("name")) or "Unknown Artist"
        album = t.get("album") or {}
        if len(recent_saved_out) < 12:
            recent_saved_out.append({
                "added_at": added_at,
                "track_name": t.get("name") or "Unknown Track",
                "artist_name": aname,
                "album_name": album.get("name") or "",
                "image_url": _pick_image(album.get("images")),
                "spotify_url": (t.get("external_urls") or {}).get("spotify"),
            })

    saved_monthly_out = [
        {"month": m, "saved": cnt}
        for m, cnt in sorted(saved_by_month.items(), key=lambda kv: kv[0])
    ]

    return {
        "connected": True,
        "fetched_at": datetime.fromtimestamp(fetched_at, tz=timezone.utc).isoformat(),
        "from_cache": from_cache,
        "account": {
            "spotify_user_id": spotify_user_id,
            "display_name": account.get("display_name") or spotify_user_id,
        },
        "recent_plays_archived": len(recent_rows),
        "heatmap": heatmap_out,
        "sessions": {
            "total_sessions": len(session_durations_min),
            "avg_minutes": round(sum(session_durations_min) / len(session_durations_min), 1) if session_durations_min else 0.0,
            "longest_minutes": round(max(session_durations_min), 1) if session_durations_min else 0.0,
            "histogram": session_histogram,
        },
        "binge_days": binge_days,
        "window_turnover": window_turnover,
        "rising_obsessions": rising_obsessions[:10],
        "cooling_staples": cooling_staples[:10],
        "track_length": {
            "avg_seconds": avg_track_sec,
            "median_seconds": median_track_sec,
            "explicit_pct": round((explicit_count / len(lt_tracks)) * 100) if lt_tracks else 0,
            "distribution": duration_distribution,
        },
        "saved_library": {
            "total_fetched": len(saved_items),
            "by_month": saved_monthly_out,
            "recent_tracks": recent_saved_out,
        },
        "warnings": snapshot.get("warnings") or [],
    }
