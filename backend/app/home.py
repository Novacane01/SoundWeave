import json
import time
from collections import Counter, defaultdict
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import quote

import httpx

from .cache import analytics_cache
from .db import db_session
from .ingest import normalize_key
from .popularity import ensure_artists_popularity
from .spotify_auth import (
    SpotifyAuthError,
    _get_active_account_row,
    get_valid_access_token,
)
from .spotify_live import (
    _fetch_raw_snapshot,
    _load_local_artist_genres,
    _load_static_counts,
    _pick_image,
    _resolve_artist_genres,
    _spotify_authed_get,
)
from .taxonomy import load_overrides

HOME_CACHE_TTL_SECONDS = 300  # 5 minutes


def _spotify_search_url(query: str) -> str:
    return f"https://open.spotify.com/search/{quote(query.strip())}"


def _fetch_currently_playing() -> Optional[Dict[str, Any]]:
    """Best-effort fetch of Spotify's currently-playing endpoint.

    Silently returns None if nothing is playing (204) or if the token lacks
    the user-read-currently-playing scope (403).
    """
    try:
        token = get_valid_access_token()
        with httpx.Client(
            headers={"User-Agent": "SoundWeave/1.0 (local personal analytics)"},
            timeout=8.0,
        ) as client:
            resp, _token = _spotify_authed_get(client, "/me/player/currently-playing", token)
            if resp.status_code != 200 or not resp.content:
                return None
            payload = resp.json()
            item = payload.get("item")
            if not isinstance(item, dict) or item.get("type") != "track":
                return None
            artists = item.get("artists") or []
            primary_artist = artists[0].get("name") if artists else "Unknown Artist"
            album = item.get("album") or {}
            ak = normalize_key(primary_artist)
            tk = normalize_key(item.get("name"))
            albk = normalize_key(album.get("name"))
            return {
                "is_playing": bool(payload.get("is_playing")),
                "track_id": item.get("id"),
                "track_name": item.get("name") or "Unknown Track",
                "artist_name": primary_artist,
                "album_name": album.get("name"),
                "image_url": _pick_image(album.get("images")),
                "duration_ms": item.get("duration_ms"),
                "progress_ms": payload.get("progress_ms"),
                "spotify_url": (item.get("external_urls") or {}).get("spotify")
                or _spotify_search_url(f"{primary_artist} {item.get('name') or ''}"),
                "artist_key": ak,
                "track_key": f"{ak}:::{tk}" if ak and tk else None,
                "album_key": f"{ak}:::{albk}" if ak and albk else None,
                "played_at": datetime.now(timezone.utc).isoformat(),
            }
    except Exception:
        return None


def _build_vibe_summary(
    genre_weights: Dict[str, float],
    genre_artists: Dict[str, List[str]],
    subgenre_counts: Counter,
) -> Dict[str, Any]:
    total = sum(v for k, v in genre_weights.items() if k != "Unclassified" and v > 0)
    ranked = sorted(
        [(g, w) for g, w in genre_weights.items() if g != "Unclassified" and w > 0],
        key=lambda x: x[1],
        reverse=True,
    )
    genres_out = [
        {
            "genre": g,
            "share": round((w / total) * 100.0, 1) if total > 0 else 0.0,
            "artists": genre_artists.get(g, [])[:3],
        }
        for g, w in ranked[:6]
    ]
    top_subgenres = [tag for tag, _cnt in subgenre_counts.most_common(6)]

    if len(genres_out) >= 2:
        summary = f"Leaning into {genres_out[0]['genre']} ({genres_out[0]['share']}%) and {genres_out[1]['genre']} ({genres_out[1]['share']}%) lately."
    elif len(genres_out) == 1:
        summary = f"Locked in on {genres_out[0]['genre']} ({genres_out[0]['share']}%) lately."
    else:
        summary = "Run metadata enrichment or connect Live Spotify to unlock genre vibe detection."

    return {
        "summary": summary,
        "top_genres": genres_out,
        "subgenres": top_subgenres,
    }


def _get_live_home(dataset_id: Optional[int], refresh: bool) -> Dict[str, Any]:
    account = _get_active_account_row()
    if not account:
        return _get_export_home(dataset_id, connected=False, fallback_reason="Spotify account not connected.")

    spotify_user_id = account["spotify_user_id"]
    warnings: List[str] = []

    try:
        snapshot, fetched_at, from_cache = _fetch_raw_snapshot(spotify_user_id, refresh=refresh)
        warnings.extend(snapshot.get("warnings") or [])
    except SpotifyAuthError as exc:
        return _get_export_home(dataset_id, connected=False, fallback_reason=str(exc))

    currently_playing = _fetch_currently_playing()

    # Read up to 60 archived recent plays (most recent first)
    with db_session() as conn:
        recent_rows = conn.execute(
            """
            SELECT played_at, played_at_epoch, track_id, track_name, artist_name,
                   album_name, album_image_url, duration_ms, popularity, track_url, artist_key
            FROM spotify_recent_plays
            WHERE spotify_user_id = ?
            ORDER BY played_at_epoch DESC
            LIMIT 80
            """,
            (spotify_user_id,),
        ).fetchall()

    # Build quick Spotify lookup maps from top_artists / top_tracks for images, genres, URLs
    sp_artist_img: Dict[str, str] = {}
    sp_artist_url: Dict[str, str] = {}
    sp_artist_genres: Dict[str, List[str]] = {}
    sp_album_url: Dict[str, str] = {}

    for tr in ("short_term", "medium_term", "long_term"):
        for a in (snapshot.get("top_artists") or {}).get(tr) or []:
            ak = normalize_key(a.get("name"))
            if not ak:
                continue
            img = _pick_image(a.get("images"))
            if img and ak not in sp_artist_img:
                sp_artist_img[ak] = img
            url = (a.get("external_urls") or {}).get("spotify")
            if url and ak not in sp_artist_url:
                sp_artist_url[ak] = url
            if a.get("genres") and ak not in sp_artist_genres:
                sp_artist_genres[ak] = list(a["genres"])

        for t in (snapshot.get("top_tracks") or {}).get(tr) or []:
            alb = t.get("album") or {}
            arts = t.get("artists") or []
            ak = normalize_key(arts[0].get("name") if arts else None)
            albk = normalize_key(alb.get("name"))
            if ak and albk:
                a_url = (alb.get("external_urls") or {}).get("spotify")
                if a_url:
                    sp_album_url.setdefault(f"{ak}:::{albk}", a_url)

    # Also grab album URLs from raw snapshot recently_played items
    for entry in snapshot.get("recently_played") or []:
        track = entry.get("track") or {}
        alb = track.get("album") or {}
        arts = track.get("artists") or []
        ak = normalize_key(arts[0].get("name") if arts else None)
        albk = normalize_key(alb.get("name"))
        if ak and albk:
            a_url = (alb.get("external_urls") or {}).get("spotify")
            if a_url:
                sp_album_url.setdefault(f"{ak}:::{albk}", a_url)
        if ak and arts:
            art_url = (arts[0].get("external_urls") or {}).get("spotify")
            if art_url:
                sp_artist_url.setdefault(ak, art_url)

    all_artist_keys: List[str] = []
    all_track_keys: List[str] = []
    all_album_keys: List[str] = []
    for r in recent_rows:
        ak = r["artist_key"] or normalize_key(r["artist_name"])
        tk = normalize_key(r["track_name"])
        albk = normalize_key(r["album_name"])
        if ak:
            all_artist_keys.append(ak)
        if ak and tk:
            all_track_keys.append(f"{ak}:::{tk}")
        if ak and albk:
            all_album_keys.append(f"{ak}:::{albk}")

    for a in (snapshot.get("top_artists") or {}).get("short_term") or []:
        ak = normalize_key(a.get("name"))
        if ak:
            all_artist_keys.append(ak)

    if currently_playing and currently_playing.get("artist_key"):
        all_artist_keys.append(currently_playing["artist_key"])
        if currently_playing.get("track_key"):
            all_track_keys.append(currently_playing["track_key"])
        if currently_playing.get("album_key"):
            all_album_keys.append(currently_playing["album_key"])

    local_meta = _load_local_artist_genres(all_artist_keys)
    static_artists, static_tracks, static_albums = _load_static_counts(
        dataset_id, all_artist_keys, all_track_keys, all_album_keys
    )
    overrides = load_overrides()

    # Backfill images for up to 8 recent artists missing art via cached Deezer
    missing_art_pairs: List[Tuple[str, str]] = []
    seen_missing = set()
    for r in recent_rows[:30]:
        ak = r["artist_key"] or normalize_key(r["artist_name"])
        if not ak or ak in seen_missing:
            continue
        has_img = bool(sp_artist_img.get(ak) or (local_meta.get(ak) or {}).get("image_url"))
        if not has_img:
            seen_missing.add(ak)
            missing_art_pairs.append((ak, r["artist_name"]))
        if len(missing_art_pairs) >= 8:
            break
    if missing_art_pairs:
        ensure_artists_popularity(missing_art_pairs, max_lookups=8)
        local_meta = _load_local_artist_genres(all_artist_keys)

    # Assemble Recent Plays, Recent Albums, Recent Artists
    recent_plays_out: List[Dict[str, Any]] = []
    albums_map: Dict[str, Dict[str, Any]] = {}
    artists_map: Dict[str, Dict[str, Any]] = {}

    genre_weights: Dict[str, float] = defaultdict(float)
    genre_artists: Dict[str, List[str]] = defaultdict(list)
    subgenre_counts: Counter = Counter()

    for idx, r in enumerate(recent_rows):
        ak = r["artist_key"] or normalize_key(r["artist_name"]) or ""
        tk = normalize_key(r["track_name"]) or ""
        albk = normalize_key(r["album_name"]) or ""
        track_entity_key = f"{ak}:::{tk}" if ak and tk else None
        album_entity_key = f"{ak}:::{albk}" if ak and albk else None

        primary_genre, _broad, raw_genres = _resolve_artist_genres(
            ak, sp_artist_genres.get(ak, []), local_meta, overrides
        )
        recency_weight = max(0.35, 1.5 - idx * 0.025)
        if primary_genre != "Unclassified":
            genre_weights[primary_genre] += recency_weight
            if r["artist_name"] not in genre_artists[primary_genre]:
                genre_artists[primary_genre].append(r["artist_name"])
        for rg in raw_genres[:3]:
            subgenre_counts[rg] += 1

        track_url = r["track_url"] or _spotify_search_url(f"{r['artist_name']} {r['track_name']}")
        play_obj = {
            "played_at": r["played_at"],
            "track_name": r["track_name"],
            "artist_name": r["artist_name"],
            "album_name": r["album_name"],
            "image_url": r["album_image_url"] or sp_artist_img.get(ak) or (local_meta.get(ak) or {}).get("image_url"),
            "duration_ms": r["duration_ms"],
            "primary_genre": primary_genre,
            "spotify_url": track_url,
            "track_key": track_entity_key,
            "artist_key": ak or None,
            "album_key": album_entity_key,
            "in_static_dataset": bool(track_entity_key and static_tracks.get(track_entity_key, 0) > 0),
        }
        if len(recent_plays_out) < 40:
            recent_plays_out.append(play_obj)

        # Group Recent Albums (preserving recency order)
        if r["album_name"] and album_entity_key:
            if album_entity_key not in albums_map:
                albums_map[album_entity_key] = {
                    "album_key": album_entity_key,
                    "album_name": r["album_name"],
                    "artist_name": r["artist_name"],
                    "artist_key": ak or None,
                    "image_url": r["album_image_url"],
                    "last_played_at": r["played_at"],
                    "recent_play_count": 0,
                    "recent_tracks": [],
                    "primary_genre": primary_genre,
                    "spotify_url": sp_album_url.get(album_entity_key)
                    or _spotify_search_url(f"{r['artist_name']} {r['album_name']}"),
                    "in_static_dataset": bool(static_albums.get(album_entity_key, 0) > 0),
                }
            alb_entry = albums_map[album_entity_key]
            alb_entry["recent_play_count"] += 1
            if r["track_name"] not in alb_entry["recent_tracks"] and len(alb_entry["recent_tracks"]) < 5:
                alb_entry["recent_tracks"].append(r["track_name"])
            if not alb_entry["image_url"] and r["album_image_url"]:
                alb_entry["image_url"] = r["album_image_url"]

        # Group Recent Artists (preserving recency order)
        if ak:
            if ak not in artists_map:
                artists_map[ak] = {
                    "artist_key": ak,
                    "artist_name": r["artist_name"],
                    "image_url": sp_artist_img.get(ak)
                    or (local_meta.get(ak) or {}).get("image_url")
                    or r["album_image_url"],
                    "last_played_at": r["played_at"],
                    "last_track_name": r["track_name"],
                    "recent_play_count": 0,
                    "primary_genre": primary_genre,
                    "spotify_url": sp_artist_url.get(ak) or _spotify_search_url(r["artist_name"]),
                    "in_static_dataset": bool(static_artists.get(ak, 0) > 0),
                }
            artists_map[ak]["recent_play_count"] += 1

    # Blend 4-week top artists into the Current Vibe so genre detection stays rich
    short_artists = (snapshot.get("top_artists") or {}).get("short_term") or []
    for idx, a in enumerate(short_artists[:20]):
        ak = normalize_key(a.get("name"))
        if not ak:
            continue
        pg, _bg, rgs = _resolve_artist_genres(ak, list(a.get("genres") or []), local_meta, overrides)
        if pg != "Unclassified":
            genre_weights[pg] += max(0.4, (20 - idx) * 0.12)
            if a.get("name") and a["name"] not in genre_artists[pg]:
                genre_artists[pg].append(a["name"])
        for rg in rgs[:2]:
            subgenre_counts[rg] += 1

    recent_albums_out = list(albums_map.values())[:12]
    recent_artists_out = list(artists_map.values())[:12]

    # Jump Back In hero
    last_played: Optional[Dict[str, Any]] = None
    if currently_playing:
        cp_ak = currently_playing.get("artist_key") or ""
        cp_pg, _bg, _rg = _resolve_artist_genres(cp_ak, sp_artist_genres.get(cp_ak, []), local_meta, overrides)
        last_played = {
            **currently_playing,
            "primary_genre": cp_pg,
            "in_static_dataset": bool(
                currently_playing.get("track_key") and static_tracks.get(currently_playing["track_key"], 0) > 0
            ),
        }
    elif recent_plays_out:
        last_played = {
            **recent_plays_out[0],
            "is_playing": False,
            "progress_ms": None,
        }

    last_album = recent_albums_out[0] if recent_albums_out else None

    return {
        "effective_source": "live",
        "connected": True,
        "account": {
            "spotify_user_id": spotify_user_id,
            "display_name": account["display_name"] or spotify_user_id,
            "avatar_url": account["avatar_url"],
        },
        "fetched_at": datetime.fromtimestamp(fetched_at, tz=timezone.utc).isoformat(),
        "from_cache": from_cache,
        "date_range_label": "Live Spotify activity",
        "last_played": last_played,
        "last_album": last_album,
        "recent_albums": recent_albums_out,
        "recent_artists": recent_artists_out,
        "recent_plays": recent_plays_out,
        "current_vibe": _build_vibe_summary(genre_weights, genre_artists, subgenre_counts),
        "warnings": warnings,
    }


def _get_export_home(
    dataset_id: Optional[int],
    connected: bool,
    fallback_reason: Optional[str] = None,
) -> Dict[str, Any]:
    warnings: List[str] = []
    if fallback_reason:
        warnings.append(fallback_reason)

    with db_session() as conn:
        if dataset_id is None:
            ds_row = conn.execute("SELECT id, name, min_ts, max_ts FROM datasets ORDER BY id ASC LIMIT 1").fetchone()
        else:
            ds_row = conn.execute(
                "SELECT id, name, min_ts, max_ts FROM datasets WHERE id = ?", (dataset_id,)
            ).fetchone()

        if not ds_row:
            return {
                "effective_source": "export",
                "connected": connected,
                "date_range_label": "No dataset loaded",
                "last_played": None,
                "last_album": None,
                "recent_albums": [],
                "recent_artists": [],
                "recent_plays": [],
                "current_vibe": _build_vibe_summary({}, {}, Counter()),
                "warnings": warnings,
            }

        ds_id = int(ds_row["id"])
        rows = conn.execute(
            """
            SELECT
                s.ts, s.ts_epoch, s.ms_played, s.track_id, s.track_name, s.artist_name, s.album_name,
                s.track_key, s.artist_key, s.album_key,
                am.primary_broad_genre, am.raw_genres_json, am.image_url AS artist_image_url,
                tm.album_image_url
            FROM streams s
            LEFT JOIN artist_metadata am ON s.artist_key = am.artist_key
            LEFT JOIN track_metadata tm ON s.track_id = tm.track_id
            WHERE s.dataset_id = ?
              AND s.media_type = 'music'
              AND s.ms_played >= 30000
              AND s.skipped = 0
              AND s.track_name IS NOT NULL
              AND s.artist_name IS NOT NULL
            ORDER BY s.ts_epoch DESC
            LIMIT 250
            """,
            (ds_id,),
        ).fetchall()

    # Backfill up to 8 missing artist images via cached Deezer so Home looks crisp
    missing_art: List[Tuple[str, str]] = []
    seen_missing = set()
    for r in rows[:60]:
        ak = r["artist_key"]
        if ak and ak not in seen_missing and not r["artist_image_url"]:
            seen_missing.add(ak)
            missing_art.append((ak, r["artist_name"]))
        if len(missing_art) >= 8:
            break

    refreshed_images: Dict[str, Optional[str]] = {}
    if missing_art:
        ensure_artists_popularity(missing_art, max_lookups=8)
        keys = [k for k, _ in missing_art]
        placeholders = ",".join("?" for _ in keys)
        with db_session() as conn:
            for r in conn.execute(
                f"SELECT artist_key, image_url FROM artist_metadata WHERE artist_key IN ({placeholders})",
                keys,
            ).fetchall():
                refreshed_images[r["artist_key"]] = r["image_url"]

    recent_plays_out: List[Dict[str, Any]] = []
    albums_map: Dict[str, Dict[str, Any]] = {}
    artists_map: Dict[str, Dict[str, Any]] = {}

    genre_weights: Dict[str, float] = defaultdict(float)
    genre_artists: Dict[str, List[str]] = defaultdict(list)
    subgenre_counts: Counter = Counter()

    for idx, r in enumerate(rows):
        ak = r["artist_key"] or normalize_key(r["artist_name"]) or ""
        tk_key = r["track_key"]
        alb_key = r["album_key"]
        primary_genre = r["primary_broad_genre"] or "Unclassified"
        raw_genres = json.loads(r["raw_genres_json"] or "[]")
        artist_img = r["artist_image_url"] or refreshed_images.get(ak)
        cover_img = r["album_image_url"] or artist_img

        recency_weight = max(0.25, 1.5 - idx * 0.01)
        if primary_genre != "Unclassified":
            genre_weights[primary_genre] += recency_weight
            if r["artist_name"] not in genre_artists[primary_genre]:
                genre_artists[primary_genre].append(r["artist_name"])
        for rg in raw_genres[:3]:
            subgenre_counts[rg] += 1

        track_url = (
            f"https://open.spotify.com/track/{r['track_id']}"
            if r["track_id"]
            else _spotify_search_url(f"{r['artist_name']} {r['track_name']}")
        )
        play_obj = {
            "played_at": r["ts"],
            "track_name": r["track_name"],
            "artist_name": r["artist_name"],
            "album_name": r["album_name"],
            "image_url": cover_img,
            "duration_ms": r["ms_played"],
            "primary_genre": primary_genre,
            "spotify_url": track_url,
            "track_key": tk_key,
            "artist_key": ak or None,
            "album_key": alb_key,
            "in_static_dataset": True,
        }
        if len(recent_plays_out) < 40:
            recent_plays_out.append(play_obj)

        if r["album_name"] and alb_key:
            if alb_key not in albums_map:
                albums_map[alb_key] = {
                    "album_key": alb_key,
                    "album_name": r["album_name"],
                    "artist_name": r["artist_name"],
                    "artist_key": ak or None,
                    "image_url": cover_img,
                    "last_played_at": r["ts"],
                    "recent_play_count": 0,
                    "recent_tracks": [],
                    "primary_genre": primary_genre,
                    "spotify_url": _spotify_search_url(f"{r['artist_name']} {r['album_name']}"),
                    "in_static_dataset": True,
                }
            alb_entry = albums_map[alb_key]
            alb_entry["recent_play_count"] += 1
            if r["track_name"] not in alb_entry["recent_tracks"] and len(alb_entry["recent_tracks"]) < 5:
                alb_entry["recent_tracks"].append(r["track_name"])
            if not alb_entry["image_url"] and cover_img:
                alb_entry["image_url"] = cover_img

        if ak:
            if ak not in artists_map:
                artists_map[ak] = {
                    "artist_key": ak,
                    "artist_name": r["artist_name"],
                    "image_url": artist_img or r["album_image_url"],
                    "last_played_at": r["ts"],
                    "last_track_name": r["track_name"],
                    "recent_play_count": 0,
                    "primary_genre": primary_genre,
                    "spotify_url": _spotify_search_url(r["artist_name"]),
                    "in_static_dataset": True,
                }
            artists_map[ak]["recent_play_count"] += 1

    recent_albums_out = list(albums_map.values())[:12]
    recent_artists_out = list(artists_map.values())[:12]
    last_played = (
        {**recent_plays_out[0], "is_playing": False, "progress_ms": None}
        if recent_plays_out
        else None
    )
    last_album = recent_albums_out[0] if recent_albums_out else None

    newest_date = rows[0]["ts"][:10] if rows else None
    oldest_date = rows[-1]["ts"][:10] if rows else None
    date_label = (
        f"Latest export activity ({oldest_date} → {newest_date})"
        if newest_date and oldest_date
        else f"Static export · {ds_row['name']}"
    )

    now_iso = datetime.now(timezone.utc).isoformat()
    return {
        "effective_source": "export",
        "connected": connected,
        "dataset_name": ds_row["name"],
        "fetched_at": now_iso,
        "from_cache": False,
        "date_range_label": date_label,
        "last_played": last_played,
        "last_album": last_album,
        "recent_albums": recent_albums_out,
        "recent_artists": recent_artists_out,
        "recent_plays": recent_plays_out,
        "current_vibe": _build_vibe_summary(genre_weights, genre_artists, subgenre_counts),
        "warnings": warnings,
    }


def get_home_recent(
    dataset_id: Optional[int] = None,
    source: str = "auto",
    refresh: bool = False,
) -> Dict[str, Any]:
    account = _get_active_account_row()
    is_connected = bool(account)
    spotify_user_id = account["spotify_user_id"] if account else "none"

    effective_req = "export" if (source == "export" or not is_connected) else "live"
    data_ver = analytics_cache.get_data_version()
    cache_key = f"home_view::{effective_req}::{spotify_user_id}::{dataset_id or 'default'}::v{data_ver}"
    now_ts = int(time.time())

    if not refresh:
        with db_session() as conn:
            row = conn.execute(
                "SELECT payload_json, fetched_at FROM spotify_live_cache WHERE cache_key = ?",
                (cache_key,),
            ).fetchone()
            if row and (now_ts - int(row["fetched_at"])) < HOME_CACHE_TTL_SECONDS:
                try:
                    cached = json.loads(row["payload_json"])
                    cached["from_cache"] = True
                    return cached
                except Exception:
                    pass

    if source == "export":
        payload = _get_export_home(dataset_id, connected=is_connected)
    elif source == "live" and not is_connected:
        payload = _get_export_home(
            dataset_id,
            connected=False,
            fallback_reason="Connect your Spotify account in Datasets & Spotify to view Live recent plays.",
        )
    elif is_connected:
        payload = _get_live_home(dataset_id, refresh=refresh)
    else:
        payload = _get_export_home(dataset_id, connected=False)

    stored_ts = int(time.time())
    payload["fetched_at"] = datetime.fromtimestamp(stored_ts, tz=timezone.utc).isoformat()
    payload["from_cache"] = False

    with db_session() as conn:
        conn.execute(
            """
            INSERT INTO spotify_live_cache (cache_key, spotify_user_id, payload_json, fetched_at)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(cache_key) DO UPDATE SET
                payload_json = excluded.payload_json,
                fetched_at = excluded.fetched_at
            """,
            (cache_key, spotify_user_id, json.dumps(payload), stored_ts),
        )

    return payload
