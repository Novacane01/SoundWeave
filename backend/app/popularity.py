import math
import re
import time
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

import httpx

from .db import db_session

DEEZER_SEARCH_ARTIST_URL = "https://api.deezer.com/search/artist"

POPULARITY_BUCKETS: List[Tuple[str, int, int]] = [
    ("0–20 Underground", 0, 20),
    ("21–40 Niche", 21, 40),
    ("41–60 Indie", 41, 60),
    ("61–80 Popular", 61, 80),
    ("81–100 Mainstream", 81, 100),
]


def _norm_compare(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "", (name or "").strip().lower())


def fans_to_popularity(nb_fan: int) -> int:
    """Map Deezer global fan count onto a Spotify-like 1..100 log10 popularity index.

    Calibration points:
      ~100 fans -> 8 | 1k -> 25 | 10k -> 42 | 100k -> 58 | 1M -> 75 | 5M -> 87 | 25M+ -> 100
    """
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


def lookup_deezer_artist_popularity(
    client: httpx.Client,
    artist_name: str,
) -> Optional[Tuple[int, Optional[str], int]]:
    """Query Deezer's free zero-key public API for an artist's global fan count.

    Returns (popularity_1_to_100, picture_medium_url, nb_fan) or None.
    """
    cleaned = (artist_name or "").strip()
    if not cleaned:
        return None
    try:
        resp = client.get(
            DEEZER_SEARCH_ARTIST_URL,
            params={"q": cleaned, "limit": 6},
            timeout=12.0,
        )
        if resp.status_code != 200:
            return None
        payload = resp.json()
        items = payload.get("data") or []
        if not items:
            return None

        target_low = cleaned.lower()
        target_alnum = _norm_compare(cleaned)

        # 1. Exact case-insensitive matches (break ties by highest nb_fan)
        exact = [
            it for it in items
            if (it.get("name") or "").strip().lower() == target_low
        ]
        chosen = None
        if exact:
            chosen = max(exact, key=lambda x: int(x.get("nb_fan") or 0))
        else:
            # 2. Alphanumeric normalized match (e.g. punctuation differences)
            alnum = [
                it for it in items
                if _norm_compare(it.get("name") or "") == target_alnum and target_alnum
            ]
            if alnum:
                chosen = max(alnum, key=lambda x: int(x.get("nb_fan") or 0))
            else:
                # 3. Close prefix/contains match on top result
                first = items[0]
                first_alnum = _norm_compare(first.get("name") or "")
                if target_alnum and first_alnum and (
                    target_alnum in first_alnum or first_alnum in target_alnum
                ):
                    chosen = first

        if not chosen:
            return None

        nb_fan = int(chosen.get("nb_fan") or 0)
        pop = fans_to_popularity(nb_fan)
        pic = chosen.get("picture_medium") or chosen.get("picture_big") or chosen.get("picture")
        return pop, pic, nb_fan
    except Exception:
        return None


def ensure_artists_popularity(
    artists: List[Tuple[str, str]],
    max_lookups: int = 55,
) -> Dict[str, int]:
    """Ensure cached popularity scores exist in artist_metadata for the given (artist_key, artist_name) pairs.

    Reads from SQLite first; fetches any missing artists via Deezer's free public API and caches permanently.
    """
    dedup: Dict[str, str] = {}
    for ak, aname in artists:
        if ak and aname and ak not in dedup:
            dedup[ak] = aname
    if not dedup:
        return {}

    keys = list(dedup.keys())
    placeholders = ",".join("?" for _ in keys)
    cached_pops: Dict[str, int] = {}
    existing_keys: set = set()

    with db_session() as conn:
        rows = conn.execute(
            f"SELECT artist_key, popularity FROM artist_metadata WHERE artist_key IN ({placeholders})",
            keys,
        ).fetchall()
        for r in rows:
            existing_keys.add(r["artist_key"])
            if r["popularity"] is not None:
                cached_pops[r["artist_key"]] = int(r["popularity"])

    missing = [(ak, dedup[ak]) for ak in keys if ak not in cached_pops][:max_lookups]
    if not missing:
        return cached_pops

    now_iso = datetime.now(timezone.utc).isoformat()
    updates: List[Tuple[Any, ...]] = []
    inserts: List[Tuple[Any, ...]] = []

    try:
        with httpx.Client(
            headers={"User-Agent": "SpotifyStatsStudio/1.0 (local personal analytics)"},
            timeout=12.0,
        ) as client:
            for idx, (ak, aname) in enumerate(missing):
                found = lookup_deezer_artist_popularity(client, aname)
                if found:
                    pop, pic, _nb_fan = found
                    cached_pops[ak] = pop
                    if ak in existing_keys:
                        updates.append((pop, pic, now_iso, ak))
                    else:
                        inserts.append((ak, aname, pic, pop, "deezer", now_iso))
                if idx + 1 < len(missing):
                    time.sleep(0.08)
    except Exception:
        pass

    if updates or inserts:
        with db_session() as conn:
            if updates:
                conn.executemany(
                    """
                    UPDATE artist_metadata
                    SET popularity = COALESCE(popularity, ?),
                        image_url = COALESCE(NULLIF(image_url, ''), ?),
                        source = CASE
                            WHEN source IS NULL OR source = '' THEN 'deezer'
                            WHEN source LIKE '%deezer%' THEN source
                            ELSE source || '+deezer'
                        END,
                        enriched_at = COALESCE(enriched_at, ?)
                    WHERE artist_key = ?
                    """,
                    updates,
                )
            if inserts:
                conn.executemany(
                    """
                    INSERT OR IGNORE INTO artist_metadata (
                        artist_key, artist_name, raw_genres_json, broad_genres_json,
                        primary_broad_genre, image_url, popularity, source, enriched_at
                    ) VALUES (?, ?, '[]', '[]', NULL, ?, ?, ?, ?)
                    """,
                    inserts,
                )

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
