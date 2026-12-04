import json
import random
import re
import time
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Set, Tuple
from urllib.parse import quote

import httpx

from .cache import analytics_cache
from .db import db_session
from .enrichment import get_raw_settings
from .ingest import normalize_key
from .popularity import fans_to_popularity
from .spotify_auth import SpotifyAuthError, _get_active_account_row
from .spotify_live import (
    _fetch_raw_snapshot,
    _load_local_artist_genres,
    _resolve_artist_genres,
)
from .taxonomy import load_overrides

DEEZER_API = "https://api.deezer.com"
LASTFM_API = "https://ws.audioscrobbler.com/2.0/"
REC_CACHE_TTL_SECONDS = 300  # 5 minutes

# Curated Deezer genre IDs & Last.fm tags mapped to SoundWeave broad genres.
# Deezer genre IDs are stable public taxonomy IDs.
GENRE_DISCOVERY_CATALOG: Dict[str, Dict[str, Any]] = {
    "Indie & Alternative": {
        "deezer_genre_id": 85,
        "lastfm_tag": "indie",
        "search_terms": ["indie rock", "dream pop", "alternative indie"],
    },
    "Rock": {
        "deezer_genre_id": 152,
        "lastfm_tag": "rock",
        "search_terms": ["classic rock", "garage rock", "modern rock"],
    },
    "Pop": {
        "deezer_genre_id": 132,
        "lastfm_tag": "pop",
        "search_terms": ["synth pop", "art pop", "indie pop"],
    },
    "Hip-Hop & Rap": {
        "deezer_genre_id": 116,
        "lastfm_tag": "hip-hop",
        "search_terms": ["boom bap", "alternative hip hop", "jazz rap"],
    },
    "Electronic": {
        "deezer_genre_id": 106,
        "lastfm_tag": "electronic",
        "search_terms": ["downtempo electronic", "house electronic", "ambient electronic"],
    },
    "R&B & Soul": {
        "deezer_genre_id": 165,
        "lastfm_tag": "soul",
        "search_terms": ["neo soul", "alternative r&b", "classic soul"],
    },
    "Jazz": {
        "deezer_genre_id": 129,
        "lastfm_tag": "jazz",
        "search_terms": ["modal jazz", "nu jazz", "cool jazz"],
    },
    "Metal": {
        "deezer_genre_id": 464,
        "lastfm_tag": "metal",
        "search_terms": ["progressive metal", "post metal", "heavy metal"],
    },
    "Punk & Post-Punk": {
        "deezer_genre_id": 85,
        "lastfm_tag": "post-punk",
        "search_terms": ["post-punk", "shoegaze", "new wave punk"],
    },
    "Folk & Country": {
        "deezer_genre_id": 466,
        "lastfm_tag": "folk",
        "search_terms": ["indie folk", "americana folk", "acoustic folk"],
    },
    "Funk & Disco": {
        "deezer_genre_id": 169,
        "lastfm_tag": "funk",
        "search_terms": ["funk groove", "nu disco", "boogie funk"],
    },
    "Classical & Instrumental": {
        "deezer_genre_id": 98,
        "lastfm_tag": "classical",
        "search_terms": ["modern classical", "ambient piano", "instrumental"],
    },
    "Blues & Reggae": {
        "deezer_genre_id": 144,
        "lastfm_tag": "reggae",
        "search_terms": ["dub reggae", "electric blues", "roots reggae"],
    },
    "Latin & World": {
        "deezer_genre_id": 197,
        "lastfm_tag": "bossa nova",
        "search_terms": ["bossa nova", "afrobeat", "latin indie"],
    },
}


def _now_epoch() -> int:
    return int(time.time())


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _spotify_search_url(query: str) -> str:
    return f"https://open.spotify.com/search/{quote(query.strip())}"


def _norm_compare(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "", (text or "").strip().lower())


def _make_item_key(entity_type: str, artist_name: str, title: str = "") -> str:
    ak = normalize_key(artist_name) or _norm_compare(artist_name)
    if entity_type == "artist":
        return f"artist::{ak}"
    tk = normalize_key(title) or _norm_compare(title)
    return f"{entity_type}::{ak}:::{tk}"


def _extract_year(date_str: Optional[str]) -> Optional[int]:
    if not date_str or len(date_str) < 4:
        return None
    prefix = date_str[:4]
    return int(prefix) if prefix.isdigit() else None


def _http_client() -> httpx.Client:
    return httpx.Client(
        headers={"User-Agent": "SoundWeave/1.0 (local personal music discovery)"},
        timeout=9.0,
        follow_redirects=True,
    )


# ── Deezer & Last.fm Helpers ──────────────────────────────────────────────────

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


def _deezer_find_artist(client: httpx.Client, artist_name: str) -> Optional[Dict[str, Any]]:
    cleaned = (artist_name or "").strip()
    if not cleaned:
        return None
    data = _deezer_get(client, "/search/artist", params={"q": cleaned, "limit": 6})
    items = (data or {}).get("data") or []
    if not items:
        return None
    target_low = cleaned.lower()
    target_norm = _norm_compare(cleaned)
    for item in items:
        cand = (item.get("name") or "").strip()
        if cand.lower() == target_low or _norm_compare(cand) == target_norm:
            return item
    return items[0]


def _deezer_related_artists(client: httpx.Client, deezer_artist_id: int, limit: int = 16) -> List[Dict[str, Any]]:
    data = _deezer_get(client, f"/artist/{deezer_artist_id}/related", params={"limit": limit})
    return (data or {}).get("data") or []


def _deezer_artist_top_tracks(client: httpx.Client, deezer_artist_id: int, limit: int = 8) -> List[Dict[str, Any]]:
    data = _deezer_get(client, f"/artist/{deezer_artist_id}/top", params={"limit": limit})
    return (data or {}).get("data") or []


def _deezer_artist_albums(client: httpx.Client, deezer_artist_id: int, limit: int = 6) -> List[Dict[str, Any]]:
    data = _deezer_get(client, f"/artist/{deezer_artist_id}/albums", params={"limit": limit})
    items = (data or {}).get("data") or []
    # Prefer full albums / EPs over loose singles
    albums = [a for a in items if (a.get("record_type") or "").lower() in ("album", "ep")]
    return albums or items


def _deezer_genre_artists(client: httpx.Client, genre_id: int, limit: int = 24) -> List[Dict[str, Any]]:
    data = _deezer_get(client, f"/genre/{genre_id}/artists")
    items = (data or {}).get("data") or []
    return items[:limit]


def _deezer_search_tracks(client: httpx.Client, query: str, limit: int = 20) -> List[Dict[str, Any]]:
    data = _deezer_get(client, "/search/track", params={"q": query, "limit": limit})
    return (data or {}).get("data") or []


def _lastfm_similar_artists(client: httpx.Client, api_key: str, artist_name: str, limit: int = 10) -> List[Tuple[str, float]]:
    if not api_key:
        return []
    try:
        resp = client.get(
            LASTFM_API,
            params={
                "method": "artist.getsimilar",
                "artist": artist_name,
                "api_key": api_key,
                "format": "json",
                "limit": limit,
            },
        )
        if resp.status_code != 200:
            return []
        payload = resp.json()
        artists = ((payload.get("similarartists") or {}).get("artist")) or []
        out: List[Tuple[str, float]] = []
        for a in artists:
            name = a.get("name")
            try:
                match = float(a.get("match") or 0.5)
            except Exception:
                match = 0.5
            if name:
                out.append((str(name), match))
        return out
    except Exception:
        return []


def _lastfm_tag_artists(client: httpx.Client, api_key: str, tag: str, limit: int = 18) -> List[str]:
    if not api_key:
        return []
    try:
        resp = client.get(
            LASTFM_API,
            params={
                "method": "tag.gettopartists",
                "tag": tag,
                "api_key": api_key,
                "format": "json",
                "limit": limit,
            },
        )
        if resp.status_code != 200:
            return []
        payload = resp.json()
        artists = ((payload.get("topartists") or {}).get("artist")) or []
        return [str(a["name"]) for a in artists if a.get("name")]
    except Exception:
        return []


# ── Local Profile & Feedback Store ────────────────────────────────────────────

def _load_feedback_sets() -> Tuple[Set[str], Set[str]]:
    dismissed: Set[str] = set()
    saved: Set[str] = set()
    with db_session() as conn:
        rows = conn.execute("SELECT item_key, action FROM recommendation_feedback").fetchall()
        for r in rows:
            if r["action"] == "dismissed":
                dismissed.add(r["item_key"])
            elif r["action"] == "saved":
                saved.add(r["item_key"])
    return dismissed, saved


def save_recommendation_feedback(item: Dict[str, Any], action: str) -> Dict[str, Any]:
    if action not in ("saved", "dismissed"):
        raise ValueError("Action must be 'saved' or 'dismissed'.")
    item_key = (item.get("item_key") or "").strip()
    if not item_key:
        raise ValueError("Missing item_key.")
    now_iso = _now_iso()
    with db_session() as conn:
        conn.execute(
            """
            INSERT INTO recommendation_feedback (
                item_key, entity_type, action, title, subtitle, album_name,
                image_url, preview_url, spotify_url, genre, reason, shelf, novelty, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(item_key) DO UPDATE SET
                action = excluded.action,
                title = excluded.title,
                subtitle = excluded.subtitle,
                album_name = excluded.album_name,
                image_url = COALESCE(excluded.image_url, recommendation_feedback.image_url),
                preview_url = COALESCE(excluded.preview_url, recommendation_feedback.preview_url),
                spotify_url = COALESCE(excluded.spotify_url, recommendation_feedback.spotify_url),
                genre = COALESCE(excluded.genre, recommendation_feedback.genre),
                reason = COALESCE(excluded.reason, recommendation_feedback.reason),
                shelf = COALESCE(excluded.shelf, recommendation_feedback.shelf),
                novelty = COALESCE(excluded.novelty, recommendation_feedback.novelty),
                created_at = excluded.created_at
            """,
            (
                item_key,
                item.get("entity_type") or "track",
                action,
                item.get("title") or "Untitled",
                item.get("subtitle") or "",
                item.get("album_name"),
                item.get("image_url"),
                item.get("preview_url"),
                item.get("spotify_url"),
                item.get("genre"),
                item.get("reason"),
                item.get("shelf"),
                item.get("novelty"),
                now_iso,
            ),
        )
    return {"item_key": item_key, "action": action, "created_at": now_iso}


def delete_recommendation_feedback(item_key: str) -> Dict[str, Any]:
    with db_session() as conn:
        cur = conn.execute("DELETE FROM recommendation_feedback WHERE item_key = ?", (item_key,))
    return {"item_key": item_key, "deleted": cur.rowcount > 0}


def clear_dismissed_feedback() -> Dict[str, Any]:
    with db_session() as conn:
        cur = conn.execute("DELETE FROM recommendation_feedback WHERE action = 'dismissed'")
    return {"cleared": cur.rowcount}


def list_saved_recommendations() -> List[Dict[str, Any]]:
    with db_session() as conn:
        rows = conn.execute(
            """
            SELECT item_key, entity_type, title, subtitle, album_name, image_url,
                   preview_url, spotify_url, genre, reason, shelf, novelty, created_at
            FROM recommendation_feedback
            WHERE action = 'saved'
            ORDER BY created_at DESC
            """
        ).fetchall()
    return [
        {
            **dict(r),
            "is_saved": True,
            "novelty_label": (
                "From your vault"
                if r["novelty"] == "vault"
                else "Deep cut"
                if r["novelty"] == "deep_cut"
                else "New to you"
            ),
        }
        for r in rows
    ]


def _resolve_dataset_id(dataset_id: Optional[int]) -> Optional[int]:
    with db_session() as conn:
        if dataset_id is not None:
            row = conn.execute("SELECT id FROM datasets WHERE id = ?", (dataset_id,)).fetchone()
            if row:
                return int(row["id"])
        row = conn.execute("SELECT id FROM datasets ORDER BY id ASC LIMIT 1").fetchone()
        return int(row["id"]) if row else None


def _build_taste_profile(dataset_id: Optional[int], source: str) -> Dict[str, Any]:
    """Assemble known history sets, current seed artists/genres, and dormant past genres."""
    ds_id = _resolve_dataset_id(dataset_id)
    account = _get_active_account_row()
    is_connected = bool(account)
    effective_source = "live" if (source in ("auto", "live") and is_connected) else "export"

    known_artists: Set[str] = set()
    known_tracks: Set[str] = set()
    known_albums: Set[str] = set()

    current_seed_artists: List[Tuple[str, str, str]] = []  # (artist_key, artist_name, broad_genre)
    current_genre_weights: Dict[str, float] = defaultdict(float)
    warnings: List[str] = []

    snapshot: Optional[Dict[str, Any]] = None
    if is_connected:
        try:
            snapshot, _fetched_at, _from_cache = _fetch_raw_snapshot(account["spotify_user_id"], refresh=False)
        except SpotifyAuthError as exc:
            warnings.append(str(exc))
            if effective_source == "live":
                effective_source = "export"

    # 1) Load known catalog from static export (if available)
    if ds_id is not None:
        with db_session() as conn:
            for r in conn.execute(
                """
                SELECT artist_key, COUNT(*) AS plays
                FROM streams
                WHERE dataset_id = ? AND media_type = 'music' AND ms_played >= 30000 AND artist_key IS NOT NULL
                GROUP BY artist_key
                HAVING plays >= 2
                """,
                (ds_id,),
            ).fetchall():
                known_artists.add(r["artist_key"])

            for r in conn.execute(
                """
                SELECT DISTINCT track_key
                FROM streams
                WHERE dataset_id = ? AND media_type = 'music' AND ms_played >= 30000 AND track_key IS NOT NULL
                """,
                (ds_id,),
            ).fetchall():
                known_tracks.add(r["track_key"])

            for r in conn.execute(
                """
                SELECT album_key, COUNT(*) AS plays
                FROM streams
                WHERE dataset_id = ? AND media_type = 'music' AND ms_played >= 30000 AND album_key IS NOT NULL
                GROUP BY album_key
                HAVING plays >= 2
                """,
                (ds_id,),
            ).fetchall():
                known_albums.add(r["album_key"])

    # Also add live Spotify known items
    if is_connected and account:
        with db_session() as conn:
            for r in conn.execute(
                """
                SELECT artist_key, artist_name, track_name, album_name
                FROM spotify_recent_plays
                WHERE spotify_user_id = ?
                """,
                (account["spotify_user_id"],),
            ).fetchall():
                ak = r["artist_key"] or normalize_key(r["artist_name"])
                tk = normalize_key(r["track_name"])
                albk = normalize_key(r["album_name"])
                if ak:
                    known_artists.add(ak)
                if ak and tk:
                    known_tracks.add(f"{ak}:::{tk}")
                if ak and albk:
                    known_albums.add(f"{ak}:::{albk}")

    if snapshot:
        for tr in ("short_term", "medium_term", "long_term"):
            for a in (snapshot.get("top_artists") or {}).get(tr) or []:
                ak = normalize_key(a.get("name"))
                if ak:
                    known_artists.add(ak)
            for t in (snapshot.get("top_tracks") or {}).get(tr) or []:
                arts = t.get("artists") or []
                ak = normalize_key(arts[0].get("name") if arts else None)
                tk = normalize_key(t.get("name"))
                if ak and tk:
                    known_tracks.add(f"{ak}:::{tk}")

    # 2) Build current seeds & current genre weights
    overrides = load_overrides()
    seen_seed_keys: Set[str] = set()

    if effective_source == "live" and snapshot and account:
        # Recent plays + 4w top artists
        with db_session() as conn:
            rec_rows = conn.execute(
                """
                SELECT artist_name, artist_key, COUNT(*) AS plays, MAX(played_at_epoch) AS latest
                FROM spotify_recent_plays
                WHERE spotify_user_id = ?
                GROUP BY COALESCE(artist_key, lower(artist_name))
                ORDER BY latest DESC
                LIMIT 20
                """,
                (account["spotify_user_id"],),
            ).fetchall()

        short_artists = (snapshot.get("top_artists") or {}).get("short_term") or []
        med_artists = (snapshot.get("top_artists") or {}).get("medium_term") or []

        cand_keys = [r["artist_key"] or normalize_key(r["artist_name"]) for r in rec_rows]
        cand_keys += [normalize_key(a.get("name")) for a in short_artists[:25]]
        cand_keys += [normalize_key(a.get("name")) for a in med_artists[:15]]
        local_meta = _load_local_artist_genres([k for k in cand_keys if k])

        # Prioritize 4-week top artists & recent plays
        for idx, a in enumerate(short_artists[:20]):
            ak = normalize_key(a.get("name"))
            if not ak or ak in seen_seed_keys:
                continue
            pg, _bg, _rg = _resolve_artist_genres(ak, list(a.get("genres") or []), local_meta, overrides)
            seen_seed_keys.add(ak)
            current_seed_artists.append((ak, str(a["name"]), pg))
            if pg != "Unclassified":
                current_genre_weights[pg] += max(0.5, (20 - idx) * 0.2)

        for idx, r in enumerate(rec_rows):
            ak = r["artist_key"] or normalize_key(r["artist_name"])
            if not ak:
                continue
            pg, _bg, _rg = _resolve_artist_genres(ak, [], local_meta, overrides)
            if pg != "Unclassified":
                current_genre_weights[pg] += max(0.35, 1.5 - idx * 0.06)
            if ak not in seen_seed_keys:
                seen_seed_keys.add(ak)
                current_seed_artists.append((ak, str(r["artist_name"]), pg))

        # Backfill from 6m if fewer than 8 seeds
        if len(current_seed_artists) < 8:
            for a in med_artists[:15]:
                ak = normalize_key(a.get("name"))
                if not ak or ak in seen_seed_keys:
                    continue
                pg, _bg, _rg = _resolve_artist_genres(ak, list(a.get("genres") or []), local_meta, overrides)
                seen_seed_keys.add(ak)
                current_seed_artists.append((ak, str(a["name"]), pg))
                if pg != "Unclassified":
                    current_genre_weights[pg] += 0.4

    elif ds_id is not None:
        # Static Export: prefer latest 120 days of the dataset, fallback to full dataset top artists
        with db_session() as conn:
            max_row = conn.execute(
                "SELECT MAX(ts_epoch) AS max_ep FROM streams WHERE dataset_id = ? AND media_type = 'music'",
                (ds_id,),
            ).fetchone()
            max_ep = int(max_row["max_ep"]) if max_row and max_row["max_ep"] else 0
            cutoff_120 = max_ep - 120 * 86400

            recent_art_rows = conn.execute(
                """
                SELECT s.artist_key, MAX(s.artist_name) AS artist_name,
                       COUNT(*) AS plays, SUM(s.ms_played) / 3600000.0 AS hours,
                       COALESCE(NULLIF(am.primary_broad_genre, ''), 'Unclassified') AS primary_genre
                FROM streams s
                LEFT JOIN artist_metadata am ON s.artist_key = am.artist_key
                WHERE s.dataset_id = ? AND s.media_type = 'music'
                  AND s.ms_played >= 30000 AND s.skipped = 0
                  AND s.ts_epoch >= ? AND s.artist_key IS NOT NULL
                GROUP BY s.artist_key
                ORDER BY plays DESC, hours DESC
                LIMIT 25
                """,
                (ds_id, cutoff_120),
            ).fetchall()

            if len(recent_art_rows) < 6:
                recent_art_rows = conn.execute(
                    """
                    SELECT s.artist_key, MAX(s.artist_name) AS artist_name,
                           COUNT(*) AS plays, SUM(s.ms_played) / 3600000.0 AS hours,
                           COALESCE(NULLIF(am.primary_broad_genre, ''), 'Unclassified') AS primary_genre
                    FROM streams s
                    LEFT JOIN artist_metadata am ON s.artist_key = am.artist_key
                    WHERE s.dataset_id = ? AND s.media_type = 'music'
                      AND s.ms_played >= 30000 AND s.skipped = 0
                      AND s.artist_key IS NOT NULL
                    GROUP BY s.artist_key
                    ORDER BY plays DESC, hours DESC
                    LIMIT 25
                    """,
                    (ds_id,),
                ).fetchall()

        for r in recent_art_rows:
            ak = r["artist_key"]
            if ak and ak not in seen_seed_keys:
                seen_seed_keys.add(ak)
                current_seed_artists.append((ak, r["artist_name"], r["primary_genre"]))
            if r["primary_genre"] != "Unclassified":
                current_genre_weights[r["primary_genre"]] += float(r["hours"] or r["plays"] or 1)

    total_cur_g = sum(current_genre_weights.values()) or 1.0
    current_top_genres = sorted(
        [(g, round((w / total_cur_g) * 100.0, 1)) for g, w in current_genre_weights.items() if g in GENRE_DISCOVERY_CATALOG],
        key=lambda x: x[1],
        reverse=True,
    )

    # 3) Detect dormant / throwback genres from historical export (or 12m vs 4w live delta)
    dormant_genres: List[Dict[str, Any]] = []
    if ds_id is not None:
        with db_session() as conn:
            bounds = conn.execute(
                "SELECT MIN(ts_epoch) AS min_ep, MAX(ts_epoch) AS max_ep FROM streams WHERE dataset_id = ? AND media_type = 'music'",
                (ds_id,),
            ).fetchone()
            min_ep = int(bounds["min_ep"]) if bounds and bounds["min_ep"] else 0
            max_ep = int(bounds["max_ep"]) if bounds and bounds["max_ep"] else 0
            span_days = (max_ep - min_ep) / 86400.0 if max_ep > min_ep else 0

            if span_days >= 60:
                cutoff = max_ep - int(min(180, span_days * 0.35) * 86400)
                past_rows = conn.execute(
                    """
                    SELECT am.primary_broad_genre AS genre,
                           COUNT(*) AS plays,
                           SUM(s.ms_played) / 3600000.0 AS hours,
                           MAX(s.year) AS last_big_year
                    FROM streams s
                    JOIN artist_metadata am ON s.artist_key = am.artist_key
                    WHERE s.dataset_id = ? AND s.media_type = 'music'
                      AND s.ms_played >= 30000 AND s.skipped = 0
                      AND s.ts_epoch < ?
                      AND am.primary_broad_genre IS NOT NULL AND am.primary_broad_genre != ''
                    GROUP BY am.primary_broad_genre
                    HAVING plays >= 8
                    ORDER BY hours DESC
                    """,
                    (ds_id, cutoff),
                ).fetchall()

                # Peak year per genre
                peak_year_rows = conn.execute(
                    """
                    SELECT am.primary_broad_genre AS genre, s.year, COUNT(*) AS plays
                    FROM streams s
                    JOIN artist_metadata am ON s.artist_key = am.artist_key
                    WHERE s.dataset_id = ? AND s.media_type = 'music'
                      AND s.ms_played >= 30000 AND s.skipped = 0
                      AND s.ts_epoch < ?
                      AND am.primary_broad_genre IS NOT NULL AND am.primary_broad_genre != ''
                    GROUP BY am.primary_broad_genre, s.year
                    ORDER BY plays DESC
                    """,
                    (ds_id, cutoff),
                ).fetchall()
                peak_year_by_genre: Dict[str, int] = {}
                for pr in peak_year_rows:
                    if pr["genre"] not in peak_year_by_genre:
                        peak_year_by_genre[pr["genre"]] = int(pr["year"])

                total_past_hrs = sum(float(r["hours"] or 0) for r in past_rows) or 1.0
                cur_share_map = {g: pct / 100.0 for g, pct in current_top_genres}
                top_cur_set = {g for g, _ in current_top_genres[:2]}

                for r in past_rows:
                    g = r["genre"]
                    if g not in GENRE_DISCOVERY_CATALOG:
                        continue
                    past_share = float(r["hours"] or 0) / total_past_hrs
                    cur_share = cur_share_map.get(g, 0.0)
                    # Favor genres that were strong in the past and cooled off recently
                    dropoff = max(0.05, past_share - cur_share * 0.85)
                    if g in top_cur_set and cur_share >= past_share * 0.7:
                        dropoff *= 0.25
                    dormant_genres.append({
                        "genre": g,
                        "past_plays": int(r["plays"]),
                        "past_hours": round(float(r["hours"] or 0), 1),
                        "past_share_pct": round(past_share * 100.0, 1),
                        "current_share_pct": round(cur_share * 100.0, 1),
                        "peak_year": peak_year_by_genre.get(g) or int(r["last_big_year"]),
                        "dropoff_score": round(dropoff * (1.0 + min(past_share * 4.0, 1.5)), 4),
                    })
                dormant_genres.sort(key=lambda x: x["dropoff_score"], reverse=True)

    # Live-only fallback for dormant genres (12m long_term vs 4w short_term)
    if not dormant_genres and snapshot:
        long_artists = (snapshot.get("top_artists") or {}).get("long_term") or []
        long_keys = [normalize_key(a.get("name")) for a in long_artists if a.get("name")]
        lmeta = _load_local_artist_genres([k for k in long_keys if k])
        long_gw: Dict[str, float] = defaultdict(float)
        for idx, a in enumerate(long_artists):
            ak = normalize_key(a.get("name"))
            if not ak:
                continue
            pg, _bg, _rg = _resolve_artist_genres(ak, list(a.get("genres") or []), lmeta, overrides)
            if pg in GENRE_DISCOVERY_CATALOG:
                long_gw[pg] += max(0.3, (50 - idx) * 0.1)
        tot_l = sum(long_gw.values()) or 1.0
        cur_map = {g: pct / 100.0 for g, pct in current_top_genres}
        for g, w in sorted(long_gw.items(), key=lambda x: x[1], reverse=True):
            l_share = w / tot_l
            c_share = cur_map.get(g, 0.0)
            if l_share > c_share * 0.9:
                dormant_genres.append({
                    "genre": g,
                    "past_plays": int(round(w * 5)),
                    "past_hours": round(w, 1),
                    "past_share_pct": round(l_share * 100.0, 1),
                    "current_share_pct": round(c_share * 100.0, 1),
                    "peak_year": datetime.now(timezone.utc).year - 1,
                    "dropoff_score": round(max(0.05, l_share - c_share), 4),
                })

    # Ultimate fallback if no genres are enriched yet
    if not dormant_genres:
        top_set = {g for g, _ in current_top_genres[:2]}
        for g in ["Rock", "Electronic", "Jazz", "R&B & Soul", "Folk & Country"]:
            if g not in top_set:
                dormant_genres.append({
                    "genre": g,
                    "past_plays": 0,
                    "past_hours": 0.0,
                    "past_share_pct": 0.0,
                    "current_share_pct": 0.0,
                    "peak_year": None,
                    "dropoff_score": 0.1,
                })

    # 4) Build contrasting Wildcard genre candidates (outside top current genres)
    top_current_names = {g for g, _ in current_top_genres[:3]}
    cur_share_lookup = {g: pct for g, pct in current_top_genres}
    wildcard_candidates = [
        g for g in GENRE_DISCOVERY_CATALOG.keys()
        if g not in top_current_names
    ]
    # Sort so least-currently-played genres appear near the front (but keep variety)
    wildcard_candidates.sort(key=lambda g: cur_share_lookup.get(g, 0.0))
    if not wildcard_candidates:
        wildcard_candidates = list(GENRE_DISCOVERY_CATALOG.keys())

    return {
        "dataset_id": ds_id,
        "connected": is_connected,
        "effective_source": effective_source,
        "known_artists": known_artists,
        "known_tracks": known_tracks,
        "known_albums": known_albums,
        "seed_artists": current_seed_artists,
        "current_top_genres": current_top_genres,
        "wildcard_candidates": wildcard_candidates,
        "dormant_genres": dormant_genres,
        "warnings": warnings,
    }


def _build_card_from_deezer_track(
    track: Dict[str, Any],
    *,
    genre: str,
    reason: str,
    shelf: str,
    novelty: str,
    entity_key: Optional[str] = None,
    in_static_dataset: bool = False,
) -> Optional[Dict[str, Any]]:
    title = (track.get("title_short") or track.get("title") or "").strip()
    artist = ((track.get("artist") or {}).get("name") or "").strip()
    if not title or not artist:
        return None
    album = track.get("album") or {}
    album_name = (album.get("title") or "").strip() or None
    img = album.get("cover_medium") or album.get("cover_big") or (track.get("artist") or {}).get("picture_medium")
    preview = track.get("preview") or None
    rank_val = track.get("rank")
    pop = None
    if isinstance(rank_val, (int, float)) and rank_val > 0:
        pop = fans_to_popularity(int(rank_val))

    return {
        "item_key": _make_item_key("track", artist, title),
        "entity_type": "track",
        "title": title,
        "subtitle": artist,
        "album_name": album_name,
        "image_url": img,
        "preview_url": preview,
        "preview_track_name": title if preview else None,
        "spotify_url": _spotify_search_url(f"{artist} {title}"),
        "genre": genre,
        "reason": reason,
        "shelf": shelf,
        "novelty": novelty,
        "novelty_label": (
            "From your vault" if novelty == "vault" else "Deep cut" if novelty == "deep_cut" else "New to you"
        ),
        "popularity": pop,
        "release_year": _extract_year(track.get("release_date")),
        "duration_ms": int(track["duration"]) * 1000 if track.get("duration") else None,
        "in_static_dataset": in_static_dataset,
        "entity_key": entity_key,
    }


def _enrich_artist_into_cards(
    client: httpx.Client,
    dz_artist: Dict[str, Any],
    *,
    genre: str,
    reason: str,
    shelf: str,
    novelty: str,
    known_tracks: Set[str],
    known_albums: Set[str],
    want_artist: bool = True,
    want_tracks: int = 2,
    want_album: bool = True,
) -> List[Dict[str, Any]]:
    """Expand a Deezer artist into an Artist card, unheard Track card(s), and an Album card — all with 30s preview."""
    dz_id = dz_artist.get("id")
    name = (dz_artist.get("name") or "").strip()
    if not dz_id or not name:
        return []
    ak = normalize_key(name) or ""
    img = dz_artist.get("picture_medium") or dz_artist.get("picture_big")
    nb_fan = dz_artist.get("nb_fan")
    pop = fans_to_popularity(int(nb_fan)) if isinstance(nb_fan, (int, float)) and nb_fan > 0 else None

    top_tracks = _deezer_artist_top_tracks(client, int(dz_id), limit=8)
    albums = _deezer_artist_albums(client, int(dz_id), limit=5) if want_album else []

    # Best preview track for the Artist / Album card
    first_preview_track = next((t for t in top_tracks if t.get("preview")), None)
    cards: List[Dict[str, Any]] = []

    if want_artist:
        cards.append({
            "item_key": _make_item_key("artist", name),
            "entity_type": "artist",
            "title": name,
            "subtitle": f"{genre} artist" if genre and genre != "Unclassified" else "Recommended artist",
            "album_name": None,
            "image_url": img or ((first_preview_track or {}).get("album") or {}).get("cover_medium"),
            "preview_url": (first_preview_track or {}).get("preview"),
            "preview_track_name": (first_preview_track or {}).get("title_short") or (first_preview_track or {}).get("title"),
            "spotify_url": _spotify_search_url(name),
            "genre": genre,
            "reason": reason,
            "shelf": shelf,
            "novelty": novelty,
            "novelty_label": "Deep cut" if novelty == "deep_cut" else "New to you",
            "popularity": pop,
            "release_year": None,
            "duration_ms": None,
            "in_static_dataset": False,
            "entity_key": ak or None,
        })

    # Track cards (skip tracks already in user's history)
    added_tracks = 0
    seen_titles: Set[str] = set()
    for t in top_tracks:
        if added_tracks >= want_tracks:
            break
        t_title = (t.get("title_short") or t.get("title") or "").strip()
        tk = normalize_key(t_title) or ""
        t_norm = _norm_compare(t_title)
        if not t_title or t_norm in seen_titles:
            continue
        if ak and tk and f"{ak}:::{tk}" in known_tracks:
            continue
        seen_titles.add(t_norm)
        # Ensure artist name is attached
        if not (t.get("artist") or {}).get("name"):
            t = {**t, "artist": {"name": name, "picture_medium": img}}
        card = _build_card_from_deezer_track(
            t, genre=genre, reason=reason, shelf=shelf, novelty=novelty
        )
        if card:
            cards.append(card)
            added_tracks += 1

    # Album card (skip albums already in user's history)
    if want_album and albums:
        for alb in albums:
            alb_title = (alb.get("title") or "").strip()
            albk = normalize_key(alb_title) or ""
            if not alb_title:
                continue
            if ak and albk and f"{ak}:::{albk}" in known_albums:
                continue
            # Match a preview from top_tracks if on the same album, else artist's top preview
            alb_preview = next(
                (
                    t for t in top_tracks
                    if t.get("preview") and _norm_compare((t.get("album") or {}).get("title") or "") == _norm_compare(alb_title)
                ),
                first_preview_track,
            )
            cards.append({
                "item_key": _make_item_key("album", name, alb_title),
                "entity_type": "album",
                "title": alb_title,
                "subtitle": name,
                "album_name": alb_title,
                "image_url": alb.get("cover_medium") or alb.get("cover_big") or img,
                "preview_url": (alb_preview or {}).get("preview"),
                "preview_track_name": (alb_preview or {}).get("title_short") or (alb_preview or {}).get("title"),
                "spotify_url": _spotify_search_url(f"{name} {alb_title}"),
                "genre": genre,
                "reason": reason,
                "shelf": shelf,
                "novelty": novelty,
                "novelty_label": "Deep cut" if novelty == "deep_cut" else "New to you",
                "popularity": pop,
                "release_year": _extract_year(alb.get("release_date")),
                "duration_ms": None,
                "in_static_dataset": False,
                "entity_key": f"{ak}:::{albk}" if ak and albk else None,
            })
            break

    return cards


def _build_vibe_shelf(
    client: httpx.Client,
    profile: Dict[str, Any],
    lastfm_key: str,
    allow_known_deep_cuts: bool,
    seed_offset: int,
) -> Dict[str, Any]:
    seeds = profile["seed_artists"]
    known_artists: Set[str] = profile["known_artists"]
    known_tracks: Set[str] = profile["known_tracks"]
    known_albums: Set[str] = profile["known_albums"]

    if not seeds:
        return {
            "id": "vibe",
            "title": "On Your Vibe",
            "subtitle": "Tailored to what you've been listening to lately",
            "seed_artists": [],
            "items": [],
        }

    # Rotate through the top 15 seed artists using seed_offset so Refresh surfaces fresh picks
    pool = seeds[:16]
    start_idx = (seed_offset * 3) % len(pool)
    rotated = pool[start_idx:] + pool[:start_idx]
    active_seeds = rotated[:5]

    # Candidate related artists: artist_key -> {dz_artist, score, matched_seeds, genre}
    related_pool: Dict[str, Dict[str, Any]] = {}
    seed_dz_objects: List[Tuple[str, str, str, Dict[str, Any]]] = []

    def _fetch_seed_neighbors(seed_tuple: Tuple[str, str, str]):
        s_ak, s_name, s_genre = seed_tuple
        dz = _deezer_find_artist(client, s_name)
        rels = _deezer_related_artists(client, int(dz["id"]), limit=14) if dz and dz.get("id") else []
        lfm = _lastfm_similar_artists(client, lastfm_key, s_name, limit=8) if lastfm_key else []
        return s_ak, s_name, s_genre, dz, rels, lfm

    with ThreadPoolExecutor(max_workers=4) as ex:
        results = list(ex.map(_fetch_seed_neighbors, active_seeds))

    for s_ak, s_name, s_genre, dz, rels, lfm in results:
        if dz:
            seed_dz_objects.append((s_ak, s_name, s_genre, dz))
        for rank_idx, rel in enumerate(rels):
            r_name = (rel.get("name") or "").strip()
            r_ak = normalize_key(r_name)
            if not r_ak or r_ak == s_ak:
                continue
            if r_ak in known_artists:
                continue
            entry = related_pool.setdefault(
                r_ak,
                {"dz_artist": rel, "score": 0.0, "matched_seeds": [], "genre": s_genre},
            )
            entry["score"] += max(0.3, 1.4 - rank_idx * 0.07)
            if s_name not in entry["matched_seeds"]:
                entry["matched_seeds"].append(s_name)
            if entry["genre"] == "Unclassified" and s_genre != "Unclassified":
                entry["genre"] = s_genre

        # Last.fm similarity boost: boost existing Deezer candidates or look up top new ones
        for l_name, match_score in lfm[:5]:
            l_ak = normalize_key(l_name)
            if not l_ak or l_ak in known_artists or l_ak == s_ak:
                continue
            if l_ak in related_pool:
                related_pool[l_ak]["score"] += 1.2 * match_score
                if s_name not in related_pool[l_ak]["matched_seeds"]:
                    related_pool[l_ak]["matched_seeds"].append(s_name)
            elif len(related_pool) < 28:
                found_dz = _deezer_find_artist(client, l_name)
                if found_dz and found_dz.get("id"):
                    related_pool[l_ak] = {
                        "dz_artist": found_dz,
                        "score": 1.1 * match_score,
                        "matched_seeds": [s_name],
                        "genre": s_genre,
                    }

    ranked_related = sorted(related_pool.values(), key=lambda x: x["score"], reverse=True)
    # Mild deterministic shuffle within top window using seed_offset for freshness
    rng = random.Random(f"vibe-{seed_offset}")
    top_slice = ranked_related[:18]
    if seed_offset > 0 and len(top_slice) > 8:
        rng.shuffle(top_slice)
    chosen_new = top_slice[:8]

    cards: List[Dict[str, Any]] = []

    def _expand_new(cand: Dict[str, Any]) -> List[Dict[str, Any]]:
        matched = cand["matched_seeds"][:2]
        reason = (
            f"Because you've been listening to {matched[0]} & {matched[1]}"
            if len(matched) >= 2
            else f"Because you've been listening to {matched[0]}"
        )
        return _enrich_artist_into_cards(
            client,
            cand["dz_artist"],
            genre=cand["genre"] if cand["genre"] != "Unclassified" else (
                profile["current_top_genres"][0][0] if profile["current_top_genres"] else "Discovery"
            ),
            reason=reason,
            shelf="vibe",
            novelty="new",
            known_tracks=known_tracks,
            known_albums=known_albums,
            want_artist=True,
            want_tracks=1,
            want_album=True,
        )

    with ThreadPoolExecutor(max_workers=5) as ex:
        for batch in ex.map(_expand_new, chosen_new):
            cards.extend(batch)

    # Optionally mix in unheard deep-cut tracks & albums by artists the user already loves
    deep_cut_cards: List[Dict[str, Any]] = []
    if allow_known_deep_cuts and seed_dz_objects:
        def _expand_deep_cut(s_tuple: Tuple[str, str, str, Dict[str, Any]]) -> List[Dict[str, Any]]:
            _s_ak, s_name, s_genre, dz = s_tuple
            return _enrich_artist_into_cards(
                client,
                dz,
                genre=s_genre if s_genre != "Unclassified" else "Deep Cut",
                reason=f"Unheard deep cut from {s_name}",
                shelf="vibe",
                novelty="deep_cut",
                known_tracks=known_tracks,
                known_albums=known_albums,
                want_artist=False,
                want_tracks=1,
                want_album=True,
            )

        with ThreadPoolExecutor(max_workers=3) as ex:
            for batch in ex.map(_expand_deep_cut, seed_dz_objects[:3]):
                deep_cut_cards.extend(batch)

    balanced_items = _dedupe_and_balance(cards)
    if deep_cut_cards:
        dc_balanced = _dedupe_and_balance(deep_cut_cards)
        # Weave up to 4 deep cuts cleanly into the top results so toggling deep cuts is immediately rewarding
        insert_slots = [2, 5, 8, 11]
        for slot, dc_item in zip(insert_slots, dc_balanced[:4]):
            pos = min(slot, len(balanced_items))
            balanced_items.insert(pos, dc_item)
        balanced_items = _enforce_shelf_uniqueness(balanced_items)[:20]

    return {
        "id": "vibe",
        "title": "On Your Vibe",
        "subtitle": (
            f"Built from your recent rotation ({', '.join(s[1] for s in active_seeds[:3])})"
            if active_seeds
            else "Tailored to your current listening"
        ),
        "seed_artists": [s[1] for s in active_seeds],
        "items": balanced_items,
    }


def _discover_by_genre(
    client: httpx.Client,
    genre_name: str,
    *,
    shelf: str,
    reason_template: str,
    known_artists: Set[str],
    known_tracks: Set[str],
    known_albums: Set[str],
    lastfm_key: str,
    seed_offset: int,
    allow_known_deep_cuts: bool = False,
) -> List[Dict[str, Any]]:
    cfg = GENRE_DISCOVERY_CATALOG.get(genre_name) or {
        "deezer_genre_id": 85,
        "lastfm_tag": genre_name.lower(),
        "search_terms": [genre_name],
    }

    dz_artists: List[Dict[str, Any]] = []
    seen_ak: Set[str] = set()

    # 1) Optional Last.fm top artists for this tag (great editorial taste)
    if lastfm_key and cfg.get("lastfm_tag"):
        lfm_names = _lastfm_tag_artists(client, lastfm_key, cfg["lastfm_tag"], limit=16)
        rng = random.Random(f"lfm-{genre_name}-{seed_offset}")
        rng.shuffle(lfm_names)
        for name in lfm_names:
            ak = normalize_key(name)
            if not ak or ak in seen_ak or (ak in known_artists and not allow_known_deep_cuts):
                continue
            found = _deezer_find_artist(client, name)
            if found and found.get("id"):
                seen_ak.add(ak)
                dz_artists.append(found)
            if len(dz_artists) >= 6:
                break

    # 2) Deezer genre chart artists (zero-key!)
    if len(dz_artists) < 9 and cfg.get("deezer_genre_id"):
        chart_artists = _deezer_genre_artists(client, int(cfg["deezer_genre_id"]), limit=35)
        rng = random.Random(f"dz-genre-{genre_name}-{seed_offset}")
        rng.shuffle(chart_artists)
        for a in chart_artists:
            name = (a.get("name") or "").strip()
            ak = normalize_key(name)
            if not ak or ak in seen_ak or not a.get("id"):
                continue
            if ak in known_artists and not allow_known_deep_cuts:
                continue
            seen_ak.add(ak)
            dz_artists.append(a)
            if len(dz_artists) >= 9:
                break

    # 3) Deezer search tracks fallback for subgenre-specific flavors (like Punk & Post-Punk)
    search_terms = cfg.get("search_terms") or [genre_name]
    term = search_terms[seed_offset % len(search_terms)]
    if len(dz_artists) < 8:
        tracks = _deezer_search_tracks(client, term, limit=25)
        for t in tracks:
            art = t.get("artist") or {}
            name = (art.get("name") or "").strip()
            ak = normalize_key(name)
            if not ak or ak in seen_ak or not art.get("id"):
                continue
            if ak in known_artists and not allow_known_deep_cuts:
                continue
            seen_ak.add(ak)
            dz_artists.append(art)
            if len(dz_artists) >= 8:
                break

    cards: List[Dict[str, Any]] = []

    def _expand(a: Dict[str, Any]) -> List[Dict[str, Any]]:
        ak = normalize_key(a.get("name")) or ""
        novelty = "deep_cut" if ak in known_artists else "new"
        return _enrich_artist_into_cards(
            client,
            a,
            genre=genre_name,
            reason=reason_template,
            shelf=shelf,
            novelty=novelty,
            known_tracks=known_tracks,
            known_albums=known_albums,
            want_artist=novelty == "new",
            want_tracks=1,
            want_album=True,
        )

    with ThreadPoolExecutor(max_workers=5) as ex:
        for batch in ex.map(_expand, dz_artists[:8]):
            cards.extend(batch)

    return cards


def _fetch_vault_throwbacks(
    client: httpx.Client,
    dataset_id: Optional[int],
    genre_name: str,
    peak_year: Optional[int],
) -> List[Dict[str, Any]]:
    """Find 1-2 forgotten favorites from the user's own static export in this dormant genre."""
    if dataset_id is None:
        return []
    with db_session() as conn:
        max_row = conn.execute(
            "SELECT MAX(ts_epoch) AS max_ep FROM streams WHERE dataset_id = ? AND media_type = 'music'",
            (dataset_id,),
        ).fetchone()
        max_ep = int(max_row["max_ep"]) if max_row and max_row["max_ep"] else 0
        cutoff = max_ep - 180 * 86400

        track_rows = conn.execute(
            """
            SELECT s.track_key, s.artist_key, MAX(s.track_name) AS track_name,
                   MAX(s.artist_name) AS artist_name, MAX(s.album_name) AS album_name,
                   MAX(s.track_id) AS track_id, COUNT(*) AS plays,
                   MAX(s.ts) AS last_played,
                   MAX(tm.album_image_url) AS album_image_url,
                   MAX(am.image_url) AS artist_image_url
            FROM streams s
            JOIN artist_metadata am ON s.artist_key = am.artist_key
            LEFT JOIN track_metadata tm ON s.track_id = tm.track_id
            WHERE s.dataset_id = ? AND s.media_type = 'music'
              AND s.ms_played >= 30000 AND s.skipped = 0
              AND am.primary_broad_genre = ?
              AND s.track_key IS NOT NULL
            GROUP BY s.track_key
            HAVING plays >= 4 AND MAX(s.ts_epoch) < ?
            ORDER BY plays DESC
            LIMIT 12
            """,
            (dataset_id, genre_name, cutoff),
        ).fetchall()

        album_row = conn.execute(
            """
            SELECT s.album_key, s.artist_key, MAX(s.album_name) AS album_name,
                   MAX(s.artist_name) AS artist_name, COUNT(*) AS plays,
                   MAX(s.ts) AS last_played,
                   MAX(tm.album_image_url) AS album_image_url,
                   MAX(am.image_url) AS artist_image_url
            FROM streams s
            JOIN artist_metadata am ON s.artist_key = am.artist_key
            LEFT JOIN track_metadata tm ON s.track_id = tm.track_id
            WHERE s.dataset_id = ? AND s.media_type = 'music'
              AND s.ms_played >= 30000 AND s.skipped = 0
              AND am.primary_broad_genre = ?
              AND s.album_key IS NOT NULL AND s.album_name IS NOT NULL
            GROUP BY s.album_key
            HAVING plays >= 6 AND MAX(s.ts_epoch) < ?
            ORDER BY plays DESC
            LIMIT 1
            """,
            (dataset_id, genre_name, cutoff),
        ).fetchone()

    vault_cards: List[Dict[str, Any]] = []
    seen_vault_artists: Set[str] = set()
    picked_vault_tracks = []
    for r in track_rows:
        v_ak = r["artist_key"] or normalize_key(r["artist_name"]) or ""
        if v_ak and v_ak in seen_vault_artists:
            continue
        if v_ak:
            seen_vault_artists.add(v_ak)
        picked_vault_tracks.append(r)
        if len(picked_vault_tracks) >= 2:
            break

    for r in picked_vault_tracks:
        last_yr = (r["last_played"] or "")[:4] or (str(peak_year) if peak_year else "earlier")
        # Quick Deezer lookup for 30s preview & cover art if missing
        preview_url = None
        img_url = r["album_image_url"] or r["artist_image_url"]
        dz_hits = _deezer_search_tracks(client, f"{r['artist_name']} {r['track_name']}", limit=3)
        if dz_hits:
            preview_url = dz_hits[0].get("preview")
            if not img_url:
                img_url = (dz_hits[0].get("album") or {}).get("cover_medium")
        spotify_url = (
            f"https://open.spotify.com/track/{r['track_id']}"
            if r["track_id"]
            else _spotify_search_url(f"{r['artist_name']} {r['track_name']}")
        )
        vault_cards.append({
            "item_key": _make_item_key("track", r["artist_name"], r["track_name"]),
            "entity_type": "track",
            "title": r["track_name"],
            "subtitle": r["artist_name"],
            "album_name": r["album_name"],
            "image_url": img_url,
            "preview_url": preview_url,
            "preview_track_name": r["track_name"] if preview_url else None,
            "spotify_url": spotify_url,
            "genre": genre_name,
            "reason": f"From your vault · {r['plays']} plays, last heard in {last_yr}",
            "shelf": "throwback",
            "novelty": "vault",
            "novelty_label": "From your vault",
            "popularity": None,
            "release_year": None,
            "duration_ms": None,
            "in_static_dataset": True,
            "entity_key": r["track_key"],
        })

    if album_row:
        last_yr = (album_row["last_played"] or "")[:4] or (str(peak_year) if peak_year else "earlier")
        img_url = album_row["album_image_url"] or album_row["artist_image_url"]
        preview_url = None
        preview_track = None
        dz_hits = _deezer_search_tracks(client, f"{album_row['artist_name']} {album_row['album_name']}", limit=2)
        if dz_hits:
            preview_url = dz_hits[0].get("preview")
            preview_track = dz_hits[0].get("title_short") or dz_hits[0].get("title")
            if not img_url:
                img_url = (dz_hits[0].get("album") or {}).get("cover_medium")
        vault_cards.append({
            "item_key": _make_item_key("album", album_row["artist_name"], album_row["album_name"]),
            "entity_type": "album",
            "title": album_row["album_name"],
            "subtitle": album_row["artist_name"],
            "album_name": album_row["album_name"],
            "image_url": img_url,
            "preview_url": preview_url,
            "preview_track_name": preview_track,
            "spotify_url": _spotify_search_url(f"{album_row['artist_name']} {album_row['album_name']}"),
            "genre": genre_name,
            "reason": f"From your vault · {album_row['plays']} plays, last heard in {last_yr}",
            "shelf": "throwback",
            "novelty": "vault",
            "novelty_label": "From your vault",
            "popularity": None,
            "release_year": None,
            "duration_ms": None,
            "in_static_dataset": True,
            "entity_key": album_row["album_key"],
        })

    return vault_cards


def _enforce_shelf_uniqueness(items: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Deduplicate items within a shelf and strictly enforce at most 1 track per artist.

    Albums and artist cards from the same artist as a recommended track remain allowed.
    """
    seen_keys: Set[str] = set()
    seen_track_artists: Set[str] = set()
    seen_artist_cards: Set[str] = set()
    out: List[Dict[str, Any]] = []
    for item in items:
        key = item.get("item_key")
        if not key or key in seen_keys:
            continue
        et = item.get("entity_type")
        if et == "track":
            ak = normalize_key(item.get("subtitle")) or _norm_compare(item.get("subtitle") or "")
            if ak and ak in seen_track_artists:
                continue
            if ak:
                seen_track_artists.add(ak)
        elif et == "artist":
            ak = normalize_key(item.get("title")) or _norm_compare(item.get("title") or "")
            if ak and ak in seen_artist_cards:
                continue
            if ak:
                seen_artist_cards.add(ak)
        seen_keys.add(key)
        out.append(item)
    return out


def _dedupe_and_balance(items: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    unique_items = _enforce_shelf_uniqueness(items)
    tracks: List[Dict[str, Any]] = []
    artists: List[Dict[str, Any]] = []
    albums: List[Dict[str, Any]] = []
    for item in unique_items:
        et = item.get("entity_type")
        if et == "track":
            tracks.append(item)
        elif et == "artist":
            artists.append(item)
        elif et == "album":
            albums.append(item)

    # Interleave so "All Mix" naturally shows Tracks, Artists, and Albums side-by-side
    balanced: List[Dict[str, Any]] = []
    t_i = a_i = alb_i = 0
    while t_i < len(tracks) or a_i < len(artists) or alb_i < len(albums):
        if t_i < len(tracks):
            balanced.append(tracks[t_i])
            t_i += 1
        if t_i < len(tracks):
            balanced.append(tracks[t_i])
            t_i += 1
        if a_i < len(artists):
            balanced.append(artists[a_i])
            a_i += 1
        if alb_i < len(albums):
            balanced.append(albums[alb_i])
            alb_i += 1
    return balanced[:20]


def _apply_live_feedback(payload: Dict[str, Any]) -> Dict[str, Any]:
    dismissed, saved = _load_feedback_sets()
    out = json.loads(json.dumps(payload))
    for shelf_key in ("vibe", "wildcard", "throwback"):
        shelf = out.get("shelves", {}).get(shelf_key)
        if not shelf:
            continue
        filtered = []
        for item in shelf.get("items") or []:
            ik = item.get("item_key")
            if ik in dismissed:
                continue
            item["is_saved"] = ik in saved
            filtered.append(item)
        shelf["items"] = filtered
    out["saved_count"] = len(saved)
    out["dismissed_count"] = len(dismissed)
    return out


def get_recommendations(
    dataset_id: Optional[int] = None,
    source: str = "auto",
    allow_known_deep_cuts: bool = False,
    wildcard_genre: Optional[str] = None,
    throwback_genre: Optional[str] = None,
    seed_offset: int = 0,
    refresh: bool = False,
) -> Dict[str, Any]:
    # Fast pre-profile cache check (avoids scanning streams / calling Spotify or Deezer on hits)
    resolved_ds_id = _resolve_dataset_id(dataset_id)
    account = _get_active_account_row()
    is_connected = bool(account)
    spotify_user_id = account["spotify_user_id"] if account else "none"
    req_effective_source = "live" if (source in ("auto", "live") and is_connected) else "export"
    data_ver = analytics_cache.get_data_version()

    request_cache_key = json.dumps(
        {
            "v": 3,
            "src": req_effective_source,
            "user": spotify_user_id,
            "ds": resolved_ds_id,
            "dv": data_ver,
            "deep": bool(allow_known_deep_cuts),
            "wc_req": wildcard_genre or "",
            "tb_req": throwback_genre or "",
            "off": int(seed_offset),
        },
        sort_keys=True,
    )

    now_ts = _now_epoch()
    if not refresh:
        with db_session() as conn:
            row = conn.execute(
                "SELECT payload_json, fetched_at FROM recommendation_cache WHERE cache_key = ?",
                (request_cache_key,),
            ).fetchone()
            if row and (now_ts - int(row["fetched_at"])) < REC_CACHE_TTL_SECONDS:
                try:
                    cached = json.loads(row["payload_json"])
                    cached["from_cache"] = True
                    return _apply_live_feedback(cached)
                except Exception:
                    pass

    profile = _build_taste_profile(dataset_id=resolved_ds_id, source=source)
    effective_source = profile["effective_source"]
    ds_id = profile["dataset_id"]

    # Pick Wildcard genre
    wildcard_candidates: List[str] = profile["wildcard_candidates"]
    if wildcard_genre and wildcard_genre in GENRE_DISCOVERY_CATALOG:
        chosen_wildcard = wildcard_genre
    else:
        chosen_wildcard = wildcard_candidates[seed_offset % len(wildcard_candidates)]

    # Pick Throwback genre
    dormant_list: List[Dict[str, Any]] = profile["dormant_genres"]
    dormant_names = [d["genre"] for d in dormant_list]
    if throwback_genre and throwback_genre in GENRE_DISCOVERY_CATALOG:
        chosen_throwback_meta = next(
            (d for d in dormant_list if d["genre"] == throwback_genre),
            {"genre": throwback_genre, "peak_year": None, "past_plays": 0, "past_share_pct": 0.0, "current_share_pct": 0.0},
        )
    else:
        chosen_throwback_meta = dormant_list[seed_offset % len(dormant_list)]
    chosen_throwback = chosen_throwback_meta["genre"]

    cache_key = json.dumps(
        {
            "v": 3,
            "src": effective_source,
            "user": spotify_user_id,
            "ds": ds_id,
            "dv": data_ver,
            "deep": bool(allow_known_deep_cuts),
            "wc": chosen_wildcard,
            "tb": chosen_throwback,
            "off": int(seed_offset),
        },
        sort_keys=True,
    )

    if not refresh:
        with db_session() as conn:
            row = conn.execute(
                "SELECT payload_json, fetched_at FROM recommendation_cache WHERE cache_key = ?",
                (cache_key,),
            ).fetchone()
            if row and (now_ts - int(row["fetched_at"])) < REC_CACHE_TTL_SECONDS:
                try:
                    cached = json.loads(row["payload_json"])
                    cached["from_cache"] = True
                    # Backfill request_cache_key so subsequent calls skip _build_taste_profile
                    conn.execute(
                        """
                        INSERT INTO recommendation_cache (cache_key, payload_json, fetched_at)
                        VALUES (?, ?, ?)
                        ON CONFLICT(cache_key) DO UPDATE SET
                            payload_json = excluded.payload_json,
                            fetched_at = excluded.fetched_at
                        """,
                        (request_cache_key, row["payload_json"], int(row["fetched_at"])),
                    )
                    return _apply_live_feedback(cached)
                except Exception:
                    pass

    raw_settings = get_raw_settings()
    lastfm_key = (raw_settings.get("lastfm_api_key") or "").strip()

    top_cur_label = (
        profile["current_top_genres"][0][0]
        if profile["current_top_genres"]
        else "your usual rotation"
    )
    wc_reason = f"Wildcard {chosen_wildcard} pick · outside your usual {top_cur_label}"

    tb_year = chosen_throwback_meta.get("peak_year")
    tb_reason = (
        f"New {chosen_throwback} discovery · throwback to your {tb_year} era"
        if tb_year
        else f"New {chosen_throwback} pick to revisit an older favorite genre"
    )

    with _http_client() as client:
        vibe_shelf = _build_vibe_shelf(
            client,
            profile,
            lastfm_key=lastfm_key,
            allow_known_deep_cuts=allow_known_deep_cuts,
            seed_offset=seed_offset,
        )

        wildcard_items = _discover_by_genre(
            client,
            chosen_wildcard,
            shelf="wildcard",
            reason_template=wc_reason,
            known_artists=profile["known_artists"],
            known_tracks=profile["known_tracks"],
            known_albums=profile["known_albums"],
            lastfm_key=lastfm_key,
            seed_offset=seed_offset,
            allow_known_deep_cuts=False,
        )

        throwback_new_items = _discover_by_genre(
            client,
            chosen_throwback,
            shelf="throwback",
            reason_template=tb_reason,
            known_artists=profile["known_artists"],
            known_tracks=profile["known_tracks"],
            known_albums=profile["known_albums"],
            lastfm_key=lastfm_key,
            seed_offset=seed_offset,
            allow_known_deep_cuts=allow_known_deep_cuts,
        )
        vault_items = _fetch_vault_throwbacks(client, ds_id, chosen_throwback, tb_year)

    # Place 1–2 vault rediscoveries naturally near the front of the Throwback shelf alongside new discoveries
    combined_throwback = _dedupe_and_balance(throwback_new_items)
    if vault_items:
        # Insert up to 2 vault cards after the first 2 new discoveries so new music stays front-and-center
        insert_pos = min(2, len(combined_throwback))
        for offset_i, vc in enumerate(vault_items[:2]):
            combined_throwback.insert(insert_pos + offset_i, vc)
        # Ensure album vault item is included if present
        if len(vault_items) > 2:
            combined_throwback.append(vault_items[2])
        combined_throwback = _enforce_shelf_uniqueness(combined_throwback)

    payload: Dict[str, Any] = {
        "effective_source": effective_source,
        "connected": profile["connected"],
        "engine": "Deezer + Last.fm" if lastfm_key else "Deezer (Zero-Key)",
        "fetched_at": _now_iso(),
        "from_cache": False,
        "seed_offset": seed_offset,
        "allow_known_deep_cuts": allow_known_deep_cuts,
        "current_top_genres": [
            {"genre": g, "share": pct} for g, pct in profile["current_top_genres"][:5]
        ],
        "available_wildcard_genres": wildcard_candidates,
        "available_throwback_genres": dormant_names,
        "shelves": {
            "vibe": vibe_shelf,
            "wildcard": {
                "id": "wildcard",
                "title": "Outside Your Vibe",
                "subtitle": f"Stretching beyond {top_cur_label} with a {chosen_wildcard} detour",
                "active_genre": chosen_wildcard,
                "items": _dedupe_and_balance(wildcard_items),
            },
            "throwback": {
                "id": "throwback",
                "title": "Past Genre Throwback",
                "subtitle": (
                    f"You loved {chosen_throwback} in {tb_year} ({chosen_throwback_meta.get('past_share_pct', 0)}% of listening) — fresh picks plus vault gems"
                    if tb_year and chosen_throwback_meta.get("past_plays", 0) > 0
                    else f"Revisiting {chosen_throwback} with fresh discoveries"
                ),
                "active_genre": chosen_throwback,
                "peak_year": tb_year,
                "past_plays": chosen_throwback_meta.get("past_plays", 0),
                "items": combined_throwback[:20],
            },
        },
        "warnings": profile["warnings"],
    }

    stored_ts = _now_epoch()
    payload["fetched_at"] = datetime.fromtimestamp(stored_ts, tz=timezone.utc).isoformat()
    payload_str = json.dumps(payload)
    with db_session() as conn:
        for ck in {cache_key, request_cache_key}:
            conn.execute(
                """
                INSERT INTO recommendation_cache (cache_key, payload_json, fetched_at)
                VALUES (?, ?, ?)
                ON CONFLICT(cache_key) DO UPDATE SET
                    payload_json = excluded.payload_json,
                    fetched_at = excluded.fetched_at
                """,
                (ck, payload_str, stored_ts),
            )

    return _apply_live_feedback(payload)
