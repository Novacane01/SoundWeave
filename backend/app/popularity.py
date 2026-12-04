import math
import re
import time
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

import httpx

from .db import db_session, resolve_artists

LISTENBRAINZ_ARTIST_POP_URL = "https://api.listenbrainz.org/1/popularity/artist"
LISTENBRAINZ_RECORDING_POP_URL = "https://api.listenbrainz.org/1/popularity/recording"
MUSICBRAINZ_ARTIST_SEARCH_URL = "https://musicbrainz.org/ws/2/artist/"
USER_AGENT = "SoundWeave/1.0 (open music analytics; https://github.com/soundweave)"

POPULARITY_BUCKETS: List[Tuple[str, int, int]] = [
    ("0–20 Underground", 0, 20),
    ("21–40 Niche", 21, 40),
    ("41–60 Indie", 41, 60),
    ("61–80 Popular", 61, 80),
    ("81–100 Mainstream", 81, 100),
]


def _norm_compare(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "", (name or "").strip().lower())


def listenbrainz_listeners_to_popularity(listeners: int) -> int:
    """Map ListenBrainz CC0 unique listener count onto a 1..100 log10 popularity scale.

    Calibration points:
      1 -> 1 | 10 -> 20 | 100 -> 40 | 1,000 -> 60 | 10,000 -> 80 | 100,000+ -> 100
    """
    if listeners <= 1:
        return 1
    val = (math.log10(int(listeners)) / 5.0) * 100.0
    return max(1, min(100, int(round(val))))


def listenbrainz_recording_listens_to_popularity(total_listens: int) -> int:
    """Map ListenBrainz CC0 recording listen count onto a 1..100 log10 popularity scale.

    Calibration points:
      1 -> 1 | 10 -> 17 | 100 -> 33 | 1,000 -> 50 | 10,000 -> 67 | 100,000 -> 83 | 1,000,000+ -> 100
    """
    if total_listens <= 1:
        return 1
    val = (math.log10(int(total_listens)) / 6.0) * 100.0
    return max(1, min(100, int(round(val))))


def fans_to_popularity(nb_fan: int) -> int:
    """Ephemeral helper for in-memory Deezer discovery cards (never persisted to SQLite)."""
    val = (math.log10(max(int(nb_fan), 10)) - 1.5) / 6.0 * 100.0
    return max(1, min(100, int(round(val))))


def lastfm_listeners_to_popularity(listeners: int) -> int:
    """Map Last.fm global listener count onto a 1..100 log10 popularity index."""
    val = (math.log10(max(int(listeners), 20)) - 1.7) / 5.2 * 100.0
    return max(1, min(100, int(round(val))))


def uniqueness_tier_label(score: Optional[int]) -> str:
    if score is None:
        return "Unscored"
    if score >= 75:
        return "Avant-Garde Cratedigger"
    if score >= 60:
        return "Deep Cut Explorer"
    if score >= 45:
        return "Indie Connoisseur"
    if score >= 30:
        return "Balanced Eclectic"
    return "Mainstream Pulse"


def lookup_listenbrainz_artist_popularity(
    client: httpx.Client,
    artist_mbids: List[str],
) -> Dict[str, Tuple[int, int]]:
    """Batch-query ListenBrainz CC0 artist popularity API.

    Returns {artist_mbid: (popularity_1_to_100, total_user_count)}.
    """
    unique = [m for m in dict.fromkeys(artist_mbids) if m]
    if not unique:
        return {}
    out: Dict[str, Tuple[int, int]] = {}
    for i in range(0, len(unique), 50):
        chunk = unique[i : i + 50]
        try:
            resp = client.post(
                LISTENBRAINZ_ARTIST_POP_URL,
                json={"artist_mbids": chunk},
                timeout=15.0,
            )
            if resp.status_code != 200:
                continue
            payload = resp.json()
            if not isinstance(payload, list):
                continue
            for item in payload:
                if not isinstance(item, dict):
                    continue
                mbid = item.get("artist_mbid")
                if not mbid:
                    continue
                users = item.get("total_user_count")
                if users is None:
                    continue
                users_int = max(0, int(users))
                out[mbid] = (listenbrainz_listeners_to_popularity(users_int), users_int)
        except Exception:
            continue
    return out


def lookup_listenbrainz_recording_popularity(
    client: httpx.Client,
    recording_mbids: List[str],
) -> Dict[str, Tuple[int, int]]:
    """Batch-query ListenBrainz CC0 recording popularity API.

    Returns {recording_mbid: (popularity_1_to_100, total_listen_count)}.
    """
    unique = [m for m in dict.fromkeys(recording_mbids) if m]
    if not unique:
        return {}
    out: Dict[str, Tuple[int, int]] = {}
    for i in range(0, len(unique), 50):
        chunk = unique[i : i + 50]
        try:
            resp = client.post(
                LISTENBRAINZ_RECORDING_POP_URL,
                json={"recording_mbids": chunk},
                timeout=15.0,
            )
            if resp.status_code != 200:
                continue
            payload = resp.json()
            if not isinstance(payload, list):
                continue
            for item in payload:
                if not isinstance(item, dict):
                    continue
                mbid = item.get("recording_mbid")
                if not mbid:
                    continue
                listens = item.get("total_listen_count")
                if listens is None:
                    continue
                listens_int = max(0, int(listens))
                out[mbid] = (listenbrainz_recording_listens_to_popularity(listens_int), listens_int)
        except Exception:
            continue
    return out


def ensure_artists_popularity(
    artists: List[Tuple[str, str]],
    max_lookups: int = 25,
) -> Dict[str, int]:
    """Resolve artist popularity from Open Catalog + Runtime Cache, fetching misses via MusicBrainz + ListenBrainz.

    Never writes proprietary Deezer/Spotify rows to SQLite.
    """
    dedup: Dict[str, str] = {}
    for ak, aname in artists:
        if ak and aname and ak not in dedup:
            dedup[ak] = aname
    if not dedup:
        return {}

    keys = list(dedup.keys())
    cached_pops: Dict[str, int] = {}
    known_mbids: Dict[str, str] = {}

    with db_session() as conn:
        resolved = resolve_artists(conn, keys)
        for ak, meta in resolved.items():
            if meta.get("popularity") is not None:
                cached_pops[ak] = int(meta["popularity"])
            if meta.get("mbid"):
                known_mbids[ak] = str(meta["mbid"])

    missing_keys = [ak for ak in keys if ak not in cached_pops][:max_lookups]
    if not missing_keys:
        return cached_pops

    now_iso = datetime.now(timezone.utc).isoformat()
    mbids_to_score: Dict[str, Tuple[str, str]] = {}  # mbid -> (artist_key, artist_name)

    try:
        with httpx.Client(
            headers={"User-Agent": USER_AGENT, "Accept": "application/json"},
            timeout=12.0,
        ) as client:
            for ak in missing_keys:
                if ak in known_mbids:
                    mbids_to_score[known_mbids[ak]] = (ak, dedup[ak])
                    continue
                # Quick MusicBrainz MBID lookup (rate-limited politely)
                try:
                    resp = client.get(
                        MUSICBRAINZ_ARTIST_SEARCH_URL,
                        params={"query": f'artist:"{dedup[ak]}"', "fmt": "json", "limit": 3},
                    )
                    if resp.status_code == 200:
                        items = resp.json().get("artists") or []
                        target_low = dedup[ak].strip().lower()
                        chosen = next(
                            (c for c in items if (c.get("name") or "").strip().lower() == target_low),
                            items[0] if items and int(items[0].get("score", 0)) >= 90 else None,
                        )
                        if chosen and chosen.get("id"):
                            mbids_to_score[chosen["id"]] = (ak, dedup[ak])
                except Exception:
                    pass
                time.sleep(1.05)

            if mbids_to_score:
                pop_by_mbid = lookup_listenbrainz_artist_popularity(client, list(mbids_to_score.keys()))
                upserts: List[Tuple[Any, ...]] = []
                for mbid, (pop, users) in pop_by_mbid.items():
                    ak, aname = mbids_to_score[mbid]
                    cached_pops[ak] = pop
                    upserts.append((ak, aname, mbid, pop, users, "listenbrainz", now_iso))

                if upserts:
                    with db_session() as conn:
                        conn.executemany(
                            """
                            INSERT INTO rtcache.rt_artist_metadata (
                                artist_key, artist_name, mbid, popularity, lb_listeners, source, enriched_at
                            ) VALUES (?, ?, ?, ?, ?, ?, ?)
                            ON CONFLICT(artist_key) DO UPDATE SET
                                mbid = COALESCE(rt_artist_metadata.mbid, excluded.mbid),
                                popularity = excluded.popularity,
                                lb_listeners = excluded.lb_listeners,
                                source = CASE
                                    WHEN rt_artist_metadata.source IS NULL OR rt_artist_metadata.source = '' THEN 'listenbrainz'
                                    WHEN rt_artist_metadata.source LIKE '%listenbrainz%' THEN rt_artist_metadata.source
                                    ELSE rt_artist_metadata.source || '+listenbrainz'
                                END,
                                enriched_at = excluded.enriched_at
                            """,
                            upserts,
                        )
    except Exception:
        pass

    return cached_pops


def compute_uniqueness_profile(
    weighted_artists: List[Dict[str, Any]],
    genre_weights: List[float],
    total_weight: Optional[float] = None,
) -> Dict[str, Any]:
    """Compute a transparent 0..100 Uniqueness Score combining Obscurity (75%) + Genre Diversity (25%).

    Each entry in weighted_artists should contain:
      name, artist_key, weight (float > 0), popularity (int | None),
      primary_genre (str), image_url (str | None), plays (int | None), rank (int | None)
    """
    scored = [
        a for a in weighted_artists
        if isinstance(a.get("popularity"), (int, float)) and float(a.get("weight") or 0) > 0
    ]
    total_w = float(total_weight) if total_weight is not None else sum(
        float(a.get("weight") or 0) for a in weighted_artists
    )
    scored_w = sum(float(a["weight"]) for a in scored)

    # Genre Shannon entropy normalized to 0..100 (8 evenly balanced genres = 100%)
    pos_genres = [float(g) for g in genre_weights if float(g) > 0]
    genre_div_score: Optional[int] = None
    if pos_genres:
        g_sum = sum(pos_genres)
        entropy = -sum((g / g_sum) * math.log2(g / g_sum) for g in pos_genres if g > 0)
        # 3.0 bits (= 8 balanced broad genres) represents full genre diversity
        genre_div_score = max(0, min(100, int(round((entropy / 3.0) * 100.0))))

    if not scored or scored_w <= 0:
        return {
            "uniqueness_score": None,
            "uniqueness_label": "Unscored",
            "obscurity_score": None,
            "genre_diversity_score": genre_div_score,
            "avg_popularity": None,
            "scored_artists": 0,
            "total_artists": len(weighted_artists),
            "coverage_ratio": 0.0,
            "buckets": [
                {"bucket": lbl, "artists": 0, "share": 0.0}
                for lbl, _, _ in POPULARITY_BUCKETS
            ],
            "hidden_gems": [],
            "mainstream_staples": [],
        }

    avg_pop = sum(float(a["weight"]) * float(a["popularity"]) for a in scored) / scored_w
    avg_pop_int = int(round(avg_pop))
    obscurity = max(0, min(100, 100 - avg_pop_int))

    if genre_div_score is not None:
        uniqueness = max(0, min(100, int(round(0.75 * obscurity + 0.25 * genre_div_score))))
    else:
        uniqueness = obscurity

    # 5-tier Popularity Spectrum (artist count + listening share %)
    buckets_out = []
    for label, lo, hi in POPULARITY_BUCKETS:
        in_b = [a for a in scored if lo <= int(a["popularity"]) <= hi]
        b_w = sum(float(a["weight"]) for a in in_b)
        buckets_out.append({
            "bucket": label,
            "artists": len(in_b),
            "share": round((b_w / scored_w) * 100.0, 1),
        })

    # Prominent artists pool (top 60 by weight) so Hidden Gems are real favorites, not 1-play outliers
    prominent = sorted(scored, key=lambda x: -float(x["weight"]))[:60]

    hidden_gems = [
        {
            "artist_key": a.get("artist_key"),
            "name": a.get("name") or "Unknown",
            "popularity": int(a["popularity"]),
            "obscurity": 100 - int(a["popularity"]),
            "primary_genre": a.get("primary_genre") or "Unclassified",
            "image_url": a.get("image_url"),
            "plays": a.get("plays"),
            "rank": a.get("rank"),
        }
        for a in sorted(prominent, key=lambda x: (int(x["popularity"]), -float(x["weight"])))[:6]
    ]

    mainstream_staples = [
        {
            "artist_key": a.get("artist_key"),
            "name": a.get("name") or "Unknown",
            "popularity": int(a["popularity"]),
            "obscurity": 100 - int(a["popularity"]),
            "primary_genre": a.get("primary_genre") or "Unclassified",
            "image_url": a.get("image_url"),
            "plays": a.get("plays"),
            "rank": a.get("rank"),
        }
        for a in sorted(prominent, key=lambda x: (-int(x["popularity"]), -float(x["weight"])))[:6]
    ]

    coverage_ratio = round(scored_w / total_w, 4) if total_w > 0 else 0.0

    return {
        "uniqueness_score": uniqueness,
        "uniqueness_label": uniqueness_tier_label(uniqueness),
        "obscurity_score": obscurity,
        "genre_diversity_score": genre_div_score,
        "avg_popularity": avg_pop_int,
        "scored_artists": len(scored),
        "total_artists": len(weighted_artists),
        "coverage_ratio": coverage_ratio,
        "buckets": buckets_out,
        "hidden_gems": hidden_gems,
        "mainstream_staples": mainstream_staples,
    }
