import calendar
import json
import math
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from typing import Any, Dict, List, Optional, Tuple

from .artwork import build_artwork_url
from .db import am_expr, artist_meta_joins, db_session, resolve_artists
from .popularity import compute_uniqueness_profile, resolve_ephemeral_deezer_popularity
from .taxonomy import load_overrides, map_tag_to_broad


@dataclass
class FilterParams:
    dataset_id: int
    start_date: Optional[str] = None
    end_date: Optional[str] = None
    min_seconds: int = 30
    include_skipped: bool = False
    shuffle_mode: str = "all"  # all | shuffle_only | intentional_only
    media_types: List[str] = field(default_factory=lambda: ["music"])
    broad_genre: Optional[str] = None


def build_where_clause(
    f: FilterParams,
    alias: str = "s",
    include_skip_filter: bool = True,
    include_min_ms: bool = True,
    include_genre_filter: bool = True,
) -> Tuple[str, List[Any], bool]:
    """Build SQL WHERE clause, params, and whether artist_metadata JOIN (am) is required."""
    clauses = [f"{alias}.dataset_id = ?"]
    params: List[Any] = [f.dataset_id]
    needs_am_join = False

    if f.media_types:
        placeholders = ",".join("?" for _ in f.media_types)
        clauses.append(f"{alias}.media_type IN ({placeholders})")
        params.extend(f.media_types)

    if include_min_ms and f.min_seconds > 0:
        clauses.append(f"{alias}.ms_played >= ?")
        params.append(f.min_seconds * 1000)

    if include_skip_filter and not f.include_skipped:
        clauses.append(f"{alias}.skipped = 0")

    if f.shuffle_mode == "shuffle_only":
        clauses.append(f"{alias}.shuffle = 1")
    elif f.shuffle_mode == "intentional_only":
        clauses.append(f"{alias}.shuffle = 0")

    if f.start_date:
        clauses.append(f"{alias}.ts >= ?")
        params.append(f"{f.start_date}T00:00:00Z")
    if f.end_date:
        clauses.append(f"{alias}.ts <= ?")
        params.append(f"{f.end_date}T23:59:59Z")

    if include_genre_filter and f.broad_genre:
        needs_am_join = True
        p_genre = am_expr("primary_broad_genre")
        b_genres = am_expr("broad_genres_json")
        if f.broad_genre == "Unclassified":
            clauses.append(f"({p_genre} IS NULL OR {p_genre} = '')")
        else:
            clauses.append(f"({p_genre} = ? OR {b_genres} LIKE ?)")
            params.append(f.broad_genre)
            params.append(f'%"{f.broad_genre}"%')

    return " AND ".join(clauses), params, needs_am_join


def _compute_streaks(dates: List[str]) -> Dict[str, Any]:
    if not dates:
        return {"longest_days": 0, "longest_start": None, "longest_end": None, "active_days": 0}
    parsed = sorted({datetime.strptime(d, "%Y-%m-%d").date() for d in dates})
    longest = 1
    longest_start = parsed[0]
    longest_end = parsed[0]
    cur = 1
    cur_start = parsed[0]
    for i in range(1, len(parsed)):
        if (parsed[i] - parsed[i - 1]).days == 1:
            cur += 1
        else:
            if cur > longest:
                longest = cur
                longest_start = cur_start
                longest_end = parsed[i - 1]
            cur = 1
            cur_start = parsed[i]
    if cur > longest:
        longest = cur
        longest_start = cur_start
        longest_end = parsed[-1]
    return {
        "longest_days": longest,
        "longest_start": longest_start.isoformat(),
        "longest_end": longest_end.isoformat(),
        "active_days": len(parsed),
    }


def get_overview(f: FilterParams) -> Dict[str, Any]:
    where_sql, params, needs_join = build_where_clause(f)
    join_sql = artist_meta_joins("s.artist_key")
    p_genre = am_expr("primary_broad_genre")
    a_name = am_expr("artist_name")
    a_pop = am_expr("popularity")

    with db_session() as conn:
        # Core KPIs + artist enrichment coverage in a single pass
        kpi = conn.execute(
            f"""
            SELECT
                COUNT(*) AS total_streams,
                COALESCE(SUM(s.ms_played), 0) AS total_ms,
                COUNT(DISTINCT s.track_key) AS unique_tracks,
                COUNT(DISTINCT s.artist_key) AS unique_artists,
                COUNT(DISTINCT s.album_key) AS unique_albums,
                AVG(s.shuffle) AS shuffle_rate,
                MIN(s.ts) AS min_ts,
                MAX(s.ts) AS max_ts,
                SUM(CASE WHEN {p_genre} IS NOT NULL AND {p_genre} != '' THEN 1 ELSE 0 END) AS genre_tagged_streams,
                COUNT(DISTINCT CASE WHEN {p_genre} IS NOT NULL AND {p_genre} != '' THEN s.artist_key END) AS enriched_artists
            FROM streams s
            {join_sql}
            WHERE {where_sql}
            """,
            params,
        ).fetchone()

        # True skip rate across all attempts (ignoring skipped filter & min_seconds so skip rate is meaningful)
        skip_where, skip_params, skip_needs_join = build_where_clause(f, include_skip_filter=False, include_min_ms=False)
        skip_row = conn.execute(
            f"""
            SELECT COUNT(*) AS attempts, SUM(s.skipped) AS skips
            FROM streams s
            {join_sql if skip_needs_join else ""}
            WHERE {skip_where}
            """,
            skip_params,
        ).fetchone()

        # Active days for streaks & daily average
        day_rows = conn.execute(
            f"""
            SELECT DISTINCT substr(s.ts, 1, 10) AS day
            FROM streams s
            {join_sql if needs_join else ""}
            WHERE {where_sql}
            """,
            params,
        ).fetchall()
        streaks = _compute_streaks([r["day"] for r in day_rows])

        # Monthly volume timeline + unique artists/tracks per month
        monthly_rows = conn.execute(
            f"""
            SELECT
                s.year_month,
                COUNT(*) AS plays,
                SUM(s.ms_played) / 3600000.0 AS hours,
                COUNT(DISTINCT s.artist_key) AS unique_artists,
                COUNT(DISTINCT s.track_key) AS unique_tracks
            FROM streams s
            {join_sql if needs_join else ""}
            WHERE {where_sql}
            GROUP BY s.year_month
            ORDER BY s.year_month
            """,
            params,
        ).fetchall()

        # Broad genre breakdown (aggregate per artist first so artist metadata joins once per artist)
        genre_rows = conn.execute(
            f"""
            WITH artist_agg AS (
                SELECT
                    s.artist_key,
                    COUNT(*) AS plays,
                    SUM(s.ms_played) / 3600000.0 AS hours
                FROM streams s
                {join_sql if needs_join else ""}
                WHERE {where_sql}
                GROUP BY s.artist_key
            )
            SELECT
                COALESCE(NULLIF({p_genre}, ''), 'Unclassified') AS genre,
                SUM(a.plays) AS plays,
                SUM(a.hours) AS hours,
                COUNT(a.artist_key) AS artists
            FROM artist_agg a
            {artist_meta_joins("a.artist_key")}
            GROUP BY genre
            ORDER BY hours DESC
            """,
            params,
        ).fetchall()

        # Release decade distribution (from enriched track metadata)
        decade_rows = conn.execute(
            f"""
            SELECT
                (tm.release_year / 10) * 10 AS decade,
                COUNT(*) AS plays,
                SUM(s.ms_played) / 3600000.0 AS hours
            FROM streams s
            JOIN rtcache.track_metadata tm ON s.track_id = tm.track_id
            {join_sql if needs_join else ""}
            WHERE {where_sql} AND tm.release_year IS NOT NULL AND tm.release_year >= 1920
            GROUP BY decade
            ORDER BY decade
            """,
            params,
        ).fetchall()

        # Artist popularity & uniqueness aggregation across active slice
        artist_pop_rows = conn.execute(
            f"""
            WITH artist_agg AS (
                SELECT
                    s.artist_key,
                    MAX(s.artist_name) AS artist_name,
                    COUNT(*) AS plays,
                    SUM(s.ms_played) / 3600000.0 AS hours
                FROM streams s
                {join_sql if needs_join else ""}
                WHERE {where_sql} AND s.artist_key IS NOT NULL
                GROUP BY s.artist_key
            )
            SELECT
                a.artist_key,
                COALESCE({a_name}, a.artist_name) AS name,
                a.plays,
                a.hours,
                {a_pop} AS popularity,
                COALESCE(NULLIF({p_genre}, ''), 'Unclassified') AS primary_genre
            FROM artist_agg a
            {artist_meta_joins("a.artist_key")}
            ORDER BY a.hours DESC
            """,
            params,
        ).fetchall()

    weighted_artists = [
        {
            "artist_key": r["artist_key"],
            "name": r["name"],
            "weight": float(r["hours"] or r["plays"] or 0),
            "popularity": r["popularity"],
            "primary_genre": r["primary_genre"],
            "image_url": build_artwork_url("artist", r["name"]),
            "plays": int(r["plays"] or 0),
            "rank": None,
        }
        for r in artist_pop_rows
    ]
    total_artist_weight = sum(float(a["weight"]) for a in weighted_artists)
    classified_genre_hours = [
        float(r["hours"] or 0)
        for r in genre_rows
        if r["genre"] != "Unclassified" and (r["hours"] or 0) > 0
    ]
    uniqueness_profile = compute_uniqueness_profile(
        weighted_artists, classified_genre_hours, total_weight=total_artist_weight
    )
    fallback_source = "listenbrainz" if uniqueness_profile["scored_artists"] > 0 else None

    total_streams = kpi["total_streams"] or 0
    total_hours = round((kpi["total_ms"] or 0) / 3600000.0, 2)
    active_days = streaks["active_days"]
    avg_daily_minutes = round(((kpi["total_ms"] or 0) / 60000.0) / active_days, 1) if active_days > 0 else 0.0
    attempts = skip_row["attempts"] or 0
    skip_rate = round((skip_row["skips"] or 0) / attempts, 4) if attempts > 0 else 0.0
    genre_coverage_streams = round((kpi["genre_tagged_streams"] or 0) / total_streams, 4) if total_streams > 0 else 0.0
    total_artists_in_slice = kpi["unique_artists"] or 0
    enriched_artists = kpi["enriched_artists"] or 0
    genre_coverage_artists = (
        round(enriched_artists / total_artists_in_slice, 4)
        if total_artists_in_slice
        else 0.0
    )

    return {
        "kpis": {
            "total_streams": total_streams,
            "total_hours": total_hours,
            "unique_tracks": kpi["unique_tracks"] or 0,
            "unique_artists": total_artists_in_slice,
            "unique_albums": kpi["unique_albums"] or 0,
            "skip_rate": skip_rate,
            "shuffle_rate": round(float(kpi["shuffle_rate"] or 0.0), 4),
            "avg_daily_minutes": avg_daily_minutes,
            "active_days": active_days,
            "longest_streak_days": streaks["longest_days"],
            "longest_streak_start": streaks["longest_start"],
            "longest_streak_end": streaks["longest_end"],
            "min_ts": kpi["min_ts"],
            "max_ts": kpi["max_ts"],
            "genre_coverage_streams": genre_coverage_streams,
            "genre_coverage_artists": genre_coverage_artists,
            "enriched_artists": enriched_artists,
            "total_artists_in_slice": total_artists_in_slice,
            "uniqueness_score": uniqueness_profile["uniqueness_score"],
            "uniqueness_label": uniqueness_profile["uniqueness_label"],
            "obscurity_score": uniqueness_profile["obscurity_score"],
            "genre_diversity_score": uniqueness_profile["genre_diversity_score"],
            "avg_popularity": uniqueness_profile["avg_popularity"],
            "popularity_coverage_ratio": uniqueness_profile["coverage_ratio"],
            "popularity_source": fallback_source,
        },
        "uniqueness": uniqueness_profile,
        "_ephemeral_pop_seed": {
            "artists": [
                {
                    "artist_key": a["artist_key"],
                    "name": a["name"],
                    "weight": a["weight"],
                    "primary_genre": a["primary_genre"],
                    "image_url": a["image_url"],
                    "plays": a["plays"],
                    "rank": None,
                }
                for a in weighted_artists[:80]
                if a["artist_key"] and a["name"]
            ],
            "genre_hours": classified_genre_hours,
            "total_weight": total_artist_weight,
            "total_artists": len(weighted_artists),
        },
        "monthly_volume": [
            {
                "year_month": r["year_month"],
                "plays": r["plays"],
                "hours": round(r["hours"], 2),
                "unique_artists": r["unique_artists"],
                "unique_tracks": r["unique_tracks"],
            }
            for r in monthly_rows
        ],
        "broad_genres": [
            {
                "genre": r["genre"],
                "plays": r["plays"],
                "hours": round(r["hours"], 2),
                "artists": r["artists"],
            }
            for r in genre_rows
        ],
        "decades": [
            {
                "decade": f"{r['decade']}s",
                "plays": r["plays"],
                "hours": round(r["hours"], 2),
            }
            for r in decade_rows
        ],
    }


def get_rankings(
    f: FilterParams,
    entity: str = "tracks",
    metric: str = "plays",
    span_penalty: float = 0.5,
    min_plays: int = 3,
    limit: int = 40,
) -> Dict[str, Any]:
    where_sql, params, needs_join = build_where_clause(f)
    join_sql = artist_meta_joins("s.artist_key")
    p_genre = am_expr("primary_broad_genre")
    r_genres = am_expr("raw_genres_json")
    a_pop = am_expr("popularity")

    # Also compute skip stats per entity on the unfiltered-skip slice
    skip_where, skip_params, skip_needs_join = build_where_clause(f, include_skip_filter=False, include_min_ms=False)

    with db_session() as conn:
        if entity == "artists":
            rows = conn.execute(
                f"""
                WITH agg AS (
                    SELECT
                        s.artist_key AS key,
                        MAX(s.artist_name) AS name,
                        '' AS subtitle,
                        COUNT(*) AS plays,
                        SUM(s.ms_played) / 3600000.0 AS hours,
                        COUNT(DISTINCT s.track_key) AS unique_tracks,
                        COUNT(DISTINCT s.album_key) AS unique_albums,
                        MIN(s.ts_epoch) AS min_epoch,
                        MAX(s.ts_epoch) AS max_epoch,
                        MIN(s.ts) AS first_played,
                        MAX(s.ts) AS last_played,
                        AVG(s.shuffle) AS shuffle_rate
                    FROM streams s
                    {join_sql if needs_join else ""}
                    WHERE {where_sql} AND s.artist_key IS NOT NULL
                    GROUP BY s.artist_key
                    HAVING plays >= ?
                )
                SELECT
                    agg.*,
                    {p_genre} AS primary_genre,
                    {r_genres} AS raw_genres_json,
                    {a_pop} AS popularity
                FROM agg
                {artist_meta_joins("agg.key")}
                """,
                params + [min_plays],
            ).fetchall()
            skip_rows = conn.execute(
                f"""
                SELECT s.artist_key AS key, COUNT(*) AS attempts, SUM(s.skipped) AS skips
                FROM streams s {join_sql if skip_needs_join else ""}
                WHERE {skip_where} AND s.artist_key IS NOT NULL
                GROUP BY s.artist_key
                """,
                skip_params,
            ).fetchall()

        elif entity == "albums":
            rows = conn.execute(
                f"""
                WITH agg AS (
                    SELECT
                        s.album_key AS key,
                        MAX(s.album_name) AS name,
                        MAX(s.artist_name) AS subtitle,
                        MAX(s.artist_key) AS artist_key,
                        COUNT(*) AS plays,
                        SUM(s.ms_played) / 3600000.0 AS hours,
                        COUNT(DISTINCT s.track_key) AS unique_tracks,
                        MIN(s.ts_epoch) AS min_epoch,
                        MAX(s.ts_epoch) AS max_epoch,
                        MIN(s.ts) AS first_played,
                        MAX(s.ts) AS last_played,
                        AVG(s.shuffle) AS shuffle_rate
                    FROM streams s
                    {join_sql if needs_join else ""}
                    WHERE {where_sql} AND s.album_key IS NOT NULL
                    GROUP BY s.album_key
                    HAVING plays >= ?
                )
                SELECT
                    agg.*,
                    {p_genre} AS primary_genre,
                    {r_genres} AS raw_genres_json,
                    {a_pop} AS popularity
                FROM agg
                {artist_meta_joins("agg.artist_key")}
                """,
                params + [min_plays],
            ).fetchall()
            skip_rows = conn.execute(
                f"""
                SELECT s.album_key AS key, COUNT(*) AS attempts, SUM(s.skipped) AS skips
                FROM streams s {join_sql if skip_needs_join else ""}
                WHERE {skip_where} AND s.album_key IS NOT NULL
                GROUP BY s.album_key
                """,
                skip_params,
            ).fetchall()

        else:  # tracks
            rows = conn.execute(
                f"""
                WITH agg AS (
                    SELECT
                        s.track_key AS key,
                        MAX(s.track_name) AS name,
                        MAX(s.artist_name) AS subtitle,
                        MAX(s.album_name) AS album_name,
                        MAX(s.artist_key) AS artist_key,
                        COUNT(*) AS plays,
                        SUM(s.ms_played) / 3600000.0 AS hours,
                        1 AS unique_tracks,
                        MIN(s.ts_epoch) AS min_epoch,
                        MAX(s.ts_epoch) AS max_epoch,
                        MIN(s.ts) AS first_played,
                        MAX(s.ts) AS last_played,
                        AVG(s.shuffle) AS shuffle_rate,
                        MAX(tm.release_year) AS release_year,
                        MAX(tm.popularity) AS track_popularity
                    FROM streams s
                    {join_sql if needs_join else ""}
                    LEFT JOIN rtcache.track_metadata tm ON s.track_id = tm.track_id
                    WHERE {where_sql} AND s.track_key IS NOT NULL
                    GROUP BY s.track_key
                    HAVING plays >= ?
                )
                SELECT
                    agg.*,
                    {p_genre} AS primary_genre,
                    {r_genres} AS raw_genres_json,
                    COALESCE(agg.track_popularity, {a_pop}) AS popularity
                FROM agg
                {artist_meta_joins("agg.artist_key")}
                """,
                params + [min_plays],
            ).fetchall()
            skip_rows = conn.execute(
                f"""
                SELECT s.track_key AS key, COUNT(*) AS attempts, SUM(s.skipped) AS skips
                FROM streams s {join_sql if skip_needs_join else ""}
                WHERE {skip_where} AND s.track_key IS NOT NULL
                GROUP BY s.track_key
                """,
                skip_params,
            ).fetchall()

    skip_map = {r["key"]: (r["skips"] / r["attempts"]) if r["attempts"] else 0.0 for r in skip_rows}

    items: List[Dict[str, Any]] = []
    for r in rows:
        plays = r["plays"]
        hours = float(r["hours"] or 0.0)
        span_days = max(14.0, (r["max_epoch"] - r["min_epoch"]) / 86400.0)
        # Span/library-age weighted intensity score (directly inspired by spot.ipynb):
        # Penalizes items spread thinly over many years, rewarding intense / recent favorites.
        span_months = max(1.0, span_days / 30.0)
        intensity_score = plays / (span_months ** max(0.0, min(1.2, span_penalty)))
        unique_tracks = r["unique_tracks"] or 1
        plays_per_track = plays / unique_tracks
        # Album depth: rewards both depth across tracks and total plays (prevents 1-track singles dominating)
        album_depth_score = plays * math.log2(1 + unique_tracks) / (unique_tracks ** 0.35)

        if metric == "hours":
            score = hours
        elif metric == "intensity":
            score = intensity_score
        elif metric == "album_depth":
            score = album_depth_score
        elif metric == "plays_per_track":
            score = plays_per_track
        else:
            score = float(plays)

        raw_genres = json.loads(r["raw_genres_json"] or "[]") if r["raw_genres_json"] else []
        if entity == "artists":
            img_url = build_artwork_url("artist", r["name"])
        elif entity == "albums":
            img_url = build_artwork_url("album", r["name"], r["subtitle"])
        else:
            img_url = build_artwork_url("track", r["name"], r["subtitle"])
        items.append({
            "key": r["key"],
            "name": r["name"],
            "subtitle": r["subtitle"],
            "album_name": r["album_name"] if "album_name" in r.keys() else None,
            "artist_key": r["artist_key"] if "artist_key" in r.keys() else (r["key"] if entity == "artists" else None),
            "plays": plays,
            "hours": round(hours, 2),
            "score": round(score, 2),
            "intensity_score": round(intensity_score, 2),
            "album_depth_score": round(album_depth_score, 2),
            "plays_per_track": round(plays_per_track, 2),
            "unique_tracks": unique_tracks,
            "span_days": round(span_days),
            "first_played": r["first_played"][:10] if r["first_played"] else None,
            "last_played": r["last_played"][:10] if r["last_played"] else None,
            "skip_rate": round(skip_map.get(r["key"], 0.0), 3),
            "shuffle_rate": round(float(r["shuffle_rate"] or 0.0), 3),
            "primary_genre": r["primary_genre"] or "Unclassified",
            "raw_genres": raw_genres[:5],
            "popularity": r["popularity"] if "popularity" in r.keys() else None,
            "image_url": img_url,
            "release_year": r["release_year"] if "release_year" in r.keys() else None,
        })

    items.sort(key=lambda x: (-x["score"], -x["plays"]))
    return {
        "entity": entity,
        "metric": metric,
        "span_penalty": span_penalty,
        "total_candidates": len(items),
        "items": items[:limit],
    }


def _bucket_period(year_month: str, granularity: str) -> str:
    year = year_month[:4]
    month = int(year_month[5:7])
    if granularity == "year":
        return year
    if granularity == "quarter":
        q = (month - 1) // 3 + 1
        return f"{year}-Q{q}"
    return year_month


def get_genre_timeline(
    f: FilterParams,
    granularity: str = "quarter",
    level: str = "broad",
    parent_genre: Optional[str] = None,
    top_n: int = 10,
    value_mode: str = "hours",
    include_unclassified: bool = False,
) -> Dict[str, Any]:
    # When inspecting genre timeline, don't filter out other genres via f.broad_genre unless parent_genre is passed
    where_sql, params, _ = build_where_clause(f, include_genre_filter=False)

    with db_session() as conn:
        cur = conn.cursor()
        cur.row_factory = None
        rows = cur.execute(
            f"""
            WITH agg AS (
                SELECT
                    s.year_month,
                    s.artist_key,
                    COUNT(*) AS plays,
                    SUM(s.ms_played) / 3600000.0 AS hours
                FROM streams s
                WHERE {where_sql}
                GROUP BY s.year_month, s.artist_key
            )
            SELECT
                agg.year_month,
                agg.artist_key,
                agg.plays,
                agg.hours,
                {am_expr("primary_broad_genre")},
                {am_expr("broad_genres_json")},
                {am_expr("raw_genres_json")}
            FROM agg
            {artist_meta_joins("agg.artist_key")}
            """,
            params,
        ).fetchall()

    bucket_genre_val: Dict[str, Dict[str, float]] = defaultdict(lambda: defaultdict(float))
    genre_totals: Counter = Counter()
    total_streams = 0
    classified_streams = 0
    all_buckets = set()
    parsed_artist_meta: Dict[Optional[str], Tuple[Optional[str], List[str], List[str]]] = {}
    overrides = load_overrides() if (level == "subgenre" and parent_genre) else None

    for ym, artist_key, plays, hours, primary, broads_json, raws_json in rows:
        bucket = _bucket_period(ym, granularity)
        all_buckets.add(bucket)
        val = float(hours) if value_mode in ("hours", "share") else float(plays)
        total_streams += plays

        cached_meta = parsed_artist_meta.get(artist_key)
        if cached_meta is None:
            broads = json.loads(broads_json) if broads_json else []
            raws = json.loads(raws_json) if raws_json else []
            cached_meta = (primary, broads, raws)
            parsed_artist_meta[artist_key] = cached_meta
        else:
            primary, broads, raws = cached_meta

        if primary:
            classified_streams += plays

        if level == "subgenre":
            if parent_genre:
                if parent_genre not in broads and primary != parent_genre:
                    continue
                matching_raws = [tag for tag in raws if map_tag_to_broad(tag, overrides) == parent_genre]
                if not matching_raws:
                    continue
                top_raws = matching_raws[:2]
            else:
                if not raws:
                    if include_unclassified:
                        bucket_genre_val[bucket]["Unclassified"] += val
                        genre_totals["Unclassified"] += val
                    continue
                # Split artist weight across top 2 raw subgenres to avoid double-counting listening hours
                top_raws = raws[:2]
            share = val / len(top_raws)
            for tag in top_raws:
                bucket_genre_val[bucket][tag] += share
                genre_totals[tag] += share
        else:
            if not primary:
                if include_unclassified:
                    bucket_genre_val[bucket]["Unclassified"] += val
                    genre_totals["Unclassified"] += val
                continue
            bucket_genre_val[bucket][primary] += val
            genre_totals[primary] += val

    sorted_buckets = sorted(all_buckets)
    top_genres = [g for g, _ in genre_totals.most_common(top_n)]
    has_other = len(genre_totals) > len(top_genres)
    series_keys = list(top_genres) + (["Other"] if has_other else [])

    timeline = []
    for b in sorted_buckets:
        bmap = bucket_genre_val[b]
        row_obj: Dict[str, Any] = {"period": b}
        raw_sum = 0.0
        vals: Dict[str, float] = {}
        for g in top_genres:
            v = bmap.get(g, 0.0)
            vals[g] = v
            raw_sum += v
        if has_other:
            other_v = sum(v for g, v in bmap.items() if g not in top_genres)
            vals["Other"] = other_v
            raw_sum += other_v

        for g in series_keys:
            if value_mode == "share":
                row_obj[g] = round((vals.get(g, 0.0) / raw_sum) * 100.0, 2) if raw_sum > 0 else 0.0
            else:
                row_obj[g] = round(vals.get(g, 0.0), 2)
        row_obj["_total"] = round(raw_sum, 2)
        timeline.append(row_obj)

    total_genre_val = sum(genre_totals.values())
    summary = [
        {
            "genre": g,
            "value": round(genre_totals[g], 2),
            "share": round((genre_totals[g] / total_genre_val) * 100.0, 2) if total_genre_val else 0.0,
        }
        for g in top_genres
    ]

    return {
        "granularity": granularity,
        "level": level,
        "parent_genre": parent_genre,
        "value_mode": value_mode,
        "series": series_keys,
        "timeline": timeline,
        "summary": summary,
        "coverage": {
            "classified_streams": classified_streams,
            "total_streams": total_streams,
            "ratio": round(classified_streams / total_streams, 4) if total_streams else 0.0,
        },
    }


def get_habits(f: FilterParams) -> Dict[str, Any]:
    where_sql, params, needs_join = build_where_clause(f)
    join_sql = artist_meta_joins("s.artist_key")
    skip_where, skip_params, skip_needs_join = build_where_clause(f, include_skip_filter=False, include_min_ms=False)

    with db_session() as conn:
        # 1. Hour x Day-of-Week Heatmap
        hm_rows = conn.execute(
            f"""
            SELECT s.day_of_week, s.hour, COUNT(*) AS plays, SUM(s.ms_played) / 3600000.0 AS hours
            FROM streams s
            {join_sql if needs_join else ""}
            WHERE {where_sql}
            GROUP BY s.day_of_week, s.hour
            """,
            params,
        ).fetchall()

        # 2. Top Binge Days
        binge_rows = conn.execute(
            f"""
            SELECT
                substr(s.ts, 1, 10) AS day,
                COUNT(*) AS plays,
                SUM(s.ms_played) / 3600000.0 AS hours,
                COUNT(DISTINCT s.artist_key) AS unique_artists
            FROM streams s
            {join_sql if needs_join else ""}
            WHERE {where_sql}
            GROUP BY day
            ORDER BY hours DESC
            LIMIT 12
            """,
            params,
        ).fetchall()

        # 3. Session lengths (split by 30-min gap) — use raw tuple cursor for speed
        ts_cur = conn.cursor()
        ts_cur.row_factory = None
        ts_rows = ts_cur.execute(
            f"""
            SELECT s.ts_epoch, s.ms_played
            FROM streams s
            {join_sql if needs_join else ""}
            WHERE {where_sql}
            ORDER BY s.ts_epoch
            """,
            params,
        ).fetchall()

        # 4. Skip-rate leaderboards (single pass for both most_skipped and zero_skip_gems)
        skip_track_rows = conn.execute(
            f"""
            SELECT
                s.track_key AS key,
                MAX(s.track_name) AS track_name,
                MAX(s.artist_name) AS artist_name,
                COUNT(*) AS attempts,
                SUM(s.skipped) AS skips,
                CAST(SUM(s.skipped) AS REAL) / COUNT(*) AS skip_rate
            FROM streams s
            {join_sql if skip_needs_join else ""}
            WHERE {skip_where} AND s.track_key IS NOT NULL
            GROUP BY s.track_key
            HAVING attempts >= 12
            """,
            skip_params,
        ).fetchall()

        # 5. Shuffle vs Intentional & unique artists by Year (single pass)
        shuffle_by_year = conn.execute(
            f"""
            SELECT
                s.year,
                COUNT(*) AS total,
                SUM(s.shuffle) AS shuffle_plays,
                SUM(CASE WHEN s.shuffle = 0 THEN 1 ELSE 0 END) AS intentional_plays,
                COUNT(DISTINCT s.artist_key) AS total_artists
            FROM streams s
            {join_sql if needs_join else ""}
            WHERE {where_sql}
            GROUP BY s.year
            ORDER BY s.year
            """,
            params,
        ).fetchall()

        # 6. Reason start / reason end breakdown
        reason_start = conn.execute(
            f"""
            SELECT COALESCE(NULLIF(s.reason_start, ''), 'unknown') AS reason, COUNT(*) AS plays
            FROM streams s {join_sql if skip_needs_join else ""}
            WHERE {skip_where}
            GROUP BY reason ORDER BY plays DESC LIMIT 8
            """,
            skip_params,
        ).fetchall()

        reason_end = conn.execute(
            f"""
            SELECT COALESCE(NULLIF(s.reason_end, ''), 'unknown') AS reason, COUNT(*) AS plays
            FROM streams s {join_sql if skip_needs_join else ""}
            WHERE {skip_where}
            GROUP BY reason ORDER BY plays DESC LIMIT 8
            """,
            skip_params,
        ).fetchall()

        # 7. Discovery rate per year (first year each artist appeared in the slice)
        first_artist_rows = conn.execute(
            f"""
            SELECT s.artist_key, MIN(s.year) AS first_year
            FROM streams s
            {join_sql if needs_join else ""}
            WHERE {where_sql} AND s.artist_key IS NOT NULL
            GROUP BY s.artist_key
            """,
            params,
        ).fetchall()

        # 8. Forgotten favorites (tracks played heavily historically, not played in last 365 days of dataset)
        max_epoch_row = conn.execute(
            "SELECT MAX(ts_epoch) AS m FROM streams WHERE dataset_id = ?", (f.dataset_id,)
        ).fetchone()
        max_epoch = max_epoch_row["m"] or 0
        cutoff_epoch = max_epoch - (365 * 86400)

        forgotten_rows = conn.execute(
            f"""
            SELECT
                s.track_key AS key,
                MAX(s.track_name) AS track_name,
                MAX(s.artist_name) AS artist_name,
                COUNT(*) AS plays,
                SUM(s.ms_played) / 3600000.0 AS hours,
                MIN(s.ts) AS first_played,
                MAX(s.ts) AS last_played,
                MAX(s.ts_epoch) AS last_epoch
            FROM streams s
            {join_sql if needs_join else ""}
            WHERE {where_sql} AND s.track_key IS NOT NULL
            GROUP BY s.track_key
            HAVING plays >= 15 AND last_epoch < ?
            ORDER BY plays DESC
            LIMIT 20
            """,
            params + [cutoff_epoch],
        ).fetchall()

        # 9. Platforms & Countries
        platform_rows = conn.execute(
            f"""
            SELECT s.platform, COUNT(*) AS plays, SUM(s.ms_played) / 3600000.0 AS hours
            FROM streams s {join_sql if needs_join else ""}
            WHERE {where_sql}
            GROUP BY s.platform
            ORDER BY hours DESC
            LIMIT 10
            """,
            params,
        ).fetchall()

        country_rows = conn.execute(
            f"""
            SELECT COALESCE(NULLIF(s.conn_country, ''), 'Unknown') AS country,
                   COUNT(*) AS plays,
                   SUM(s.ms_played) / 3600000.0 AS hours,
                   MIN(substr(s.ts, 1, 10)) AS first_seen,
                   MAX(substr(s.ts, 1, 10)) AS last_seen
            FROM streams s {join_sql if needs_join else ""}
            WHERE {where_sql}
            GROUP BY country
            ORDER BY hours DESC
            LIMIT 15
            """,
            params,
        ).fetchall()

    most_skipped = sorted(
        skip_track_rows,
        key=lambda r: (-r["skip_rate"], -r["attempts"]),
    )[:15]
    zero_skip_gems = sorted(
        (r for r in skip_track_rows if r["attempts"] >= 15 and r["skip_rate"] <= 0.08),
        key=lambda r: (-r["attempts"], r["skip_rate"]),
    )[:15]

    # Compute session distribution
    session_durations_min: List[float] = []
    if ts_rows:
        prev_epoch, cur_ms = ts_rows[0]
        for ep, ms in ts_rows[1:]:
            if ep - prev_epoch <= 1800:
                cur_ms += ms
            else:
                session_durations_min.append(cur_ms / 60000.0)
                cur_ms = ms
            prev_epoch = ep
        session_durations_min.append(cur_ms / 60000.0)

    buckets = [
        ("< 10m", 0, 10),
        ("10–30m", 10, 30),
        ("30–60m", 30, 60),
        ("1–2h", 60, 120),
        ("2–4h", 120, 240),
        ("4h+", 240, 100000),
    ]
    session_hist = []
    for label, lo, hi in buckets:
        cnt = sum(1 for d in session_durations_min if lo <= d < hi)
        session_hist.append({"bucket": label, "sessions": cnt})

    new_by_year = Counter(r["first_year"] for r in first_artist_rows)
    discovery = [
        {
            "year": r["year"],
            "total_artists": r["total_artists"],
            "new_artists": new_by_year.get(r["year"], 0),
            "returning_artists": max(0, r["total_artists"] - new_by_year.get(r["year"], 0)),
            "discovery_rate": round(new_by_year.get(r["year"], 0) / r["total_artists"], 3) if r["total_artists"] else 0.0,
        }
        for r in shuffle_by_year
        if r["total_artists"] > 0
    ]

    return {
        "heatmap": [
            {
                "day": r["day_of_week"],
                "hour": r["hour"],
                "plays": r["plays"],
                "hours": round(r["hours"], 2),
            }
            for r in hm_rows
        ],
        "binge_days": [
            {
                "day": r["day"],
                "plays": r["plays"],
                "hours": round(r["hours"], 2),
                "unique_artists": r["unique_artists"],
            }
            for r in binge_rows
        ],
        "sessions": {
            "total_sessions": len(session_durations_min),
            "avg_minutes": round(sum(session_durations_min) / len(session_durations_min), 1) if session_durations_min else 0.0,
            "longest_minutes": round(max(session_durations_min), 1) if session_durations_min else 0.0,
            "histogram": session_hist,
        },
        "skip_analysis": {
            "most_skipped": [
                {
                    "key": r["key"],
                    "track_name": r["track_name"],
                    "artist_name": r["artist_name"],
                    "attempts": r["attempts"],
                    "skips": r["skips"],
                    "skip_rate": round(r["skip_rate"], 3),
                }
                for r in most_skipped
            ],
            "zero_skip_gems": [
                {
                    "key": r["key"],
                    "track_name": r["track_name"],
                    "artist_name": r["artist_name"],
                    "attempts": r["attempts"],
                    "skips": r["skips"],
                    "skip_rate": round(r["skip_rate"], 3),
                }
                for r in zero_skip_gems
            ],
            "reason_start": [{"reason": r["reason"], "plays": r["plays"]} for r in reason_start],
            "reason_end": [{"reason": r["reason"], "plays": r["plays"]} for r in reason_end],
        },
        "shuffle_by_year": [
            {
                "year": r["year"],
                "shuffle_plays": r["shuffle_plays"],
                "intentional_plays": r["intentional_plays"],
                "shuffle_pct": round((r["shuffle_plays"] / r["total"]) * 100.0, 1) if r["total"] else 0.0,
            }
            for r in shuffle_by_year
        ],
        "discovery": discovery,
        "forgotten_favorites": [
            {
                "key": r["key"],
                "track_name": r["track_name"],
                "artist_name": r["artist_name"],
                "plays": r["plays"],
                "hours": round(r["hours"], 2),
                "first_played": r["first_played"][:10],
                "last_played": r["last_played"][:10],
            }
            for r in forgotten_rows
        ],
        "platforms": [
            {"platform": r["platform"], "plays": r["plays"], "hours": round(r["hours"], 2)}
            for r in platform_rows
        ],
        "countries": [
            {
                "country": r["country"],
                "plays": r["plays"],
                "hours": round(r["hours"], 2),
                "first_seen": r["first_seen"],
                "last_seen": r["last_seen"],
            }
            for r in country_rows
        ],
    }


def _parse_iso_date(value: Optional[str]) -> Optional[date]:
    if not value:
        return None
    try:
        return datetime.strptime(value[:10], "%Y-%m-%d").date()
    except ValueError:
        return None


def _choose_timeline_granularity(start_d: date, end_d: date) -> str:
    span_days = (end_d - start_d).days + 1
    if span_days <= 45:
        return "day"
    if span_days <= 210:
        return "week"
    return "month"


def _month_bounds(year: int, month: int) -> Tuple[date, date]:
    last_day = calendar.monthrange(year, month)[1]
    return date(year, month, 1), date(year, month, last_day)


def _format_short_date(d: date, include_year: bool = False) -> str:
    base = f"{_MONTH_SHORT[d.month]} {d.day}"
    return f"{base} '{str(d.year)[2:]}" if include_year else base


def _format_week_label(start_d: date, end_d: date) -> str:
    if start_d == end_d:
        return f"{_MONTH_SHORT[start_d.month]} {start_d.day}, {start_d.year}"
    if start_d.year == end_d.year:
        return f"{_MONTH_SHORT[start_d.month]} {start_d.day} – {_MONTH_SHORT[end_d.month]} {end_d.day}, {end_d.year}"
    return (
        f"{_MONTH_SHORT[start_d.month]} {start_d.day}, {start_d.year} – "
        f"{_MONTH_SHORT[end_d.month]} {end_d.day}, {end_d.year}"
    )


def _entity_sql_condition(entity_type: str, key: str) -> Tuple[str, str, List[Any]]:
    if entity_type == "artist":
        return "artist", "s.artist_key = ?", [key]
    if entity_type == "album":
        return "album", "s.album_key = ?", [key]
    if entity_type == "genre":
        p_genre = am_expr("primary_broad_genre")
        b_genres = am_expr("broad_genres_json")
        r_genres = am_expr("raw_genres_json")
        return (
            "genre",
            f"({p_genre} = ? OR {b_genres} LIKE ? OR {r_genres} LIKE ?)",
            [key, f'%"{key}"%', f'%"{key.lower()}"%'],
        )
    return "track", "s.track_key = ?", [key]


def _build_linear_entity_timeline(
    conn,
    *,
    where_sql: str,
    join_sql: str,
    cond: str,
    params: List[Any],
    span_start: Optional[date],
    span_end: Optional[date],
    clip_start: Optional[date],
    clip_end: Optional[date],
) -> Tuple[str, List[Dict[str, Any]]]:
    if not span_start or not span_end or span_start > span_end:
        return "month", []

    granularity = _choose_timeline_granularity(span_start, span_end)
    rows = conn.execute(
        f"""
        SELECT substr(s.ts, 1, 10) AS day_str, COUNT(*) AS plays, SUM(s.ms_played) / 3600000.0 AS hours
        FROM streams s {join_sql}
        WHERE {where_sql} AND {cond}
        GROUP BY day_str
        ORDER BY day_str
        """,
        params,
    ).fetchall()

    counts_by_bucket: Dict[str, Tuple[int, float]] = {}
    for r in rows:
        d = _parse_iso_date(r["day_str"])
        if not d:
            continue
        if granularity == "month":
            bkey = f"{d.year:04d}-{d.month:02d}"
        elif granularity == "week":
            bkey = (d - timedelta(days=d.weekday())).isoformat()
        else:
            bkey = d.isoformat()
        prev_p, prev_h = counts_by_bucket.get(bkey, (0, 0.0))
        counts_by_bucket[bkey] = (prev_p + int(r["plays"] or 0), prev_h + float(r["hours"] or 0.0))

    buckets: List[Dict[str, Any]] = []
    multi_year = span_start.year != span_end.year

    if granularity == "month":
        y, m = span_start.year, span_start.month
        end_ym = (span_end.year, span_end.month)
        while (y, m) <= end_ym:
            b_start, b_end = _month_bounds(y, m)
            eff_start = max(b_start, clip_start) if clip_start else b_start
            eff_end = min(b_end, clip_end) if clip_end else b_end
            bkey = f"{y:04d}-{m:02d}"
            plays, hours = counts_by_bucket.get(bkey, (0, 0.0))
            buckets.append(
                {
                    "bucket_key": bkey,
                    "year_month": bkey,
                    "label": f"{_MONTH_SHORT[m]} {y}",
                    "short_label": bkey,
                    "start_date": eff_start.isoformat(),
                    "end_date": eff_end.isoformat(),
                    "plays": plays,
                    "hours": round(hours, 2),
                }
            )
            if m == 12:
                y, m = y + 1, 1
            else:
                m += 1
    elif granularity == "week":
        cur = span_start - timedelta(days=span_start.weekday())
        last_monday = span_end - timedelta(days=span_end.weekday())
        while cur <= last_monday:
            w_end = cur + timedelta(days=6)
            eff_start = max(cur, clip_start) if clip_start else cur
            eff_end = min(w_end, clip_end) if clip_end else w_end
            bkey = cur.isoformat()
            plays, hours = counts_by_bucket.get(bkey, (0, 0.0))
            buckets.append(
                {
                    "bucket_key": bkey,
                    "year_month": bkey[:7],
                    "label": _format_week_label(eff_start, eff_end),
                    "short_label": _format_short_date(eff_start, include_year=multi_year),
                    "start_date": eff_start.isoformat(),
                    "end_date": eff_end.isoformat(),
                    "plays": plays,
                    "hours": round(hours, 2),
                }
            )
            cur += timedelta(days=7)
    else:
        cur = span_start
        while cur <= span_end:
            bkey = cur.isoformat()
            plays, hours = counts_by_bucket.get(bkey, (0, 0.0))
            buckets.append(
                {
                    "bucket_key": bkey,
                    "year_month": bkey[:7],
                    "label": f"{_MONTH_SHORT[cur.month]} {cur.day}, {cur.year}",
                    "short_label": _format_short_date(cur, include_year=multi_year),
                    "start_date": bkey,
                    "end_date": bkey,
                    "plays": plays,
                    "hours": round(hours, 2),
                }
            )
            cur += timedelta(days=1)

    return granularity, buckets


def _query_entity_skip_rate(conn, *, skip_where: str, join_sql: str, cond: str, params: List[Any]) -> float:
    skip_row = conn.execute(
        f"""
        SELECT COUNT(*) AS attempts, SUM(s.skipped) AS skips
        FROM streams s {join_sql}
        WHERE {skip_where} AND {cond}
        """,
        params,
    ).fetchone()
    attempts = skip_row["attempts"] or 0
    return round((skip_row["skips"] or 0) / attempts, 3) if attempts else 0.0


def _query_entity_top_children(
    conn,
    *,
    entity_type: str,
    where_sql: str,
    join_sql: str,
    cond: str,
    params: List[Any],
) -> Tuple[str, List[Dict[str, Any]]]:
    if entity_type == "genre":
        rows = conn.execute(
            f"""
            SELECT s.artist_key AS key, MAX(s.artist_name) AS name, COUNT(*) AS plays, SUM(s.ms_played)/3600000.0 AS hours
            FROM streams s {join_sql}
            WHERE {where_sql} AND {cond} AND s.artist_key IS NOT NULL
            GROUP BY s.artist_key ORDER BY plays DESC LIMIT 12
            """,
            params,
        ).fetchall()
        children_type = "artist"
    elif entity_type in ("artist", "album"):
        rows = conn.execute(
            f"""
            SELECT s.track_key AS key, MAX(s.track_name) AS name, COUNT(*) AS plays, SUM(s.ms_played)/3600000.0 AS hours
            FROM streams s {join_sql}
            WHERE {where_sql} AND {cond} AND s.track_key IS NOT NULL
            GROUP BY s.track_key ORDER BY plays DESC LIMIT 12
            """,
            params,
        ).fetchall()
        children_type = "track"
    else:
        rows = []
        children_type = "track"

    return children_type, [
        {"key": r["key"], "name": r["name"], "plays": r["plays"], "hours": round(r["hours"], 2)}
        for r in rows
    ]


def _find_peak_bucket(timeline: List[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    if not timeline:
        return None
    peak = max(timeline, key=lambda r: r["plays"])
    return peak if peak["plays"] > 0 else None


def _empty_timeline_slice(
    entity_type: str,
    key: str,
    slice_start: str,
    slice_end: str,
    granularity: str,
) -> Dict[str, Any]:
    return {
        "entity_type": entity_type,
        "key": key,
        "slice_start": slice_start,
        "slice_end": slice_end,
        "granularity": granularity,
        "plays": 0,
        "hours": 0.0,
        "skip_rate": 0.0,
        "shuffle_rate": 0.0,
        "peak_key": None,
        "peak_label": None,
        "peak_plays": 0,
        "children_type": "artist" if entity_type == "genre" else "track",
        "top_children": [],
        "timeline": [],
    }


def get_entity_detail(f: FilterParams, entity_type: str, key: str) -> Dict[str, Any]:
    where_sql, params, _ = build_where_clause(f, include_genre_filter=False)
    skip_where, skip_params, _ = build_where_clause(f, include_skip_filter=False, include_min_ms=False, include_genre_filter=False)
    join_sql = artist_meta_joins("s.artist_key")
    p_genre = am_expr("primary_broad_genre")
    b_genres = am_expr("broad_genres_json")
    r_genres = am_expr("raw_genres_json")
    a_pop = am_expr("popularity")
    entity_type, cond, cond_params = _entity_sql_condition(entity_type, key)

    with db_session() as conn:
        summary = conn.execute(
            f"""
            SELECT
                COUNT(*) AS plays,
                COALESCE(SUM(s.ms_played), 0) / 3600000.0 AS hours,
                MIN(s.ts) AS first_played,
                MAX(s.ts) AS last_played,
                AVG(s.shuffle) AS shuffle_rate,
                MAX(s.track_name) AS track_name,
                MAX(s.artist_name) AS artist_name,
                MAX(s.album_name) AS album_name,
                MAX(s.artist_key) AS artist_key,
                MAX({p_genre}) AS primary_genre,
                MAX({b_genres}) AS broad_genres_json,
                MAX({r_genres}) AS raw_genres_json,
                MAX(tm.release_year) AS release_year,
                CASE
                    WHEN ? = 'track' THEN COALESCE(MAX(tm.popularity), MAX({a_pop}))
                    ELSE MAX({a_pop})
                END AS popularity
            FROM streams s
            {join_sql}
            LEFT JOIN rtcache.track_metadata tm ON s.track_id = tm.track_id
            WHERE {where_sql} AND {cond}
            """,
            [entity_type] + params + cond_params,
        ).fetchone()

        skip_rate = _query_entity_skip_rate(
            conn,
            skip_where=skip_where,
            join_sql=join_sql,
            cond=cond,
            params=skip_params + cond_params,
        )

        first_d = _parse_iso_date(summary["first_played"])
        last_d = _parse_iso_date(summary["last_played"])
        filter_start_d = _parse_iso_date(f.start_date)
        filter_end_d = _parse_iso_date(f.end_date)
        timeline_granularity, timeline = _build_linear_entity_timeline(
            conn,
            where_sql=where_sql,
            join_sql=join_sql,
            cond=cond,
            params=params + cond_params,
            span_start=first_d,
            span_end=last_d,
            clip_start=filter_start_d,
            clip_end=filter_end_d,
        )

        children_type, top_children = _query_entity_top_children(
            conn,
            entity_type=entity_type,
            where_sql=where_sql,
            join_sql=join_sql,
            cond=cond,
            params=params + cond_params,
        )

        # Strongest session co-listening companions (within +/- 20 minutes)
        neighbors: List[Dict[str, Any]] = []
        if entity_type in ("artist", "track") and (summary["plays"] or 0) > 0:
            col_key = "artist_key" if entity_type == "artist" else "track_key"
            col_name = "artist_name" if entity_type == "artist" else "track_name"
            seq_cur = conn.cursor()
            seq_cur.row_factory = None
            all_seq = seq_cur.execute(
                f"""
                SELECT s.ts_epoch, s.{col_key}
                FROM streams s
                WHERE s.dataset_id = ? AND s.media_type = 'music' AND s.ms_played >= ?
                ORDER BY s.ts_epoch
                """,
                [f.dataset_id, f.min_seconds * 1000],
            ).fetchall()
            co_counts: Counter = Counter()
            n_len = len(all_seq)
            for idx, (t0, cur_k) in enumerate(all_seq):
                if cur_k != key:
                    continue
                for step in (-3, -2, -1, 1, 2, 3):
                    j = idx + step
                    if 0 <= j < n_len:
                        t_other, ok = all_seq[j]
                        if ok and ok != key and abs(t_other - t0) <= 1200:
                            co_counts[ok] += 2 if abs(step) == 1 else 1
            top_neighbors = co_counts.most_common(10)
            if top_neighbors:
                nb_keys = [ok for ok, _ in top_neighbors]
                placeholders = ",".join("?" for _ in nb_keys)
                meta_rows = conn.execute(
                    f"""
                    SELECT s.{col_key} AS k, MAX(s.{col_name}) AS n, MAX(s.artist_name) AS sub
                    FROM streams s
                    WHERE s.dataset_id = ? AND s.{col_key} IN ({placeholders})
                    GROUP BY s.{col_key}
                    """,
                    [f.dataset_id] + nb_keys,
                ).fetchall()
                meta_names = {r["k"]: (r["n"] or r["k"], r["sub"] or "") for r in meta_rows}
                for ok, score in top_neighbors:
                    nm, sub = meta_names.get(ok, (ok, ""))
                    neighbors.append({"key": ok, "name": nm, "subtitle": sub, "weight": score})

    title = key
    subtitle = ""
    if entity_type == "artist":
        title = summary["artist_name"] or key
        subtitle = summary["primary_genre"] or "Unclassified"
    elif entity_type == "album":
        title = summary["album_name"] or key
        subtitle = summary["artist_name"] or ""
    elif entity_type == "track":
        title = summary["track_name"] or key
        subtitle = f"{summary['artist_name'] or ''} · {summary['album_name'] or ''}".strip(" ·")
    elif entity_type == "genre":
        title = key
        subtitle = "Genre"

    peak = _find_peak_bucket(timeline)

    entity_image_url: Optional[str] = None
    if entity_type == "artist":
        entity_image_url = build_artwork_url("artist", summary["artist_name"] or key)
    elif entity_type == "album":
        entity_image_url = build_artwork_url("album", summary["album_name"] or key, summary["artist_name"])
    elif entity_type == "track":
        entity_image_url = build_artwork_url("track", summary["track_name"] or key, summary["artist_name"])

    resolved_pop = (
        int(summary["popularity"])
        if summary["popularity"] is not None and entity_type != "genre"
        else None
    )

    return {
        "entity_type": entity_type,
        "key": key,
        "title": title,
        "subtitle": subtitle,
        "image_url": entity_image_url,
        "release_year": summary["release_year"] if entity_type == "track" else None,
        "popularity": resolved_pop,
        "_ephemeral_pop_artist": (
            {"artist_key": summary["artist_key"], "artist_name": summary["artist_name"]}
            if entity_type != "genre" and summary["artist_key"] and summary["artist_name"]
            else None
        ),
        "primary_genre": summary["primary_genre"] or "Unclassified" if entity_type != "genre" else key,
        "broad_genres": json.loads(summary["broad_genres_json"] or "[]") if summary["broad_genres_json"] and entity_type != "genre" else [],
        "raw_genres": json.loads(summary["raw_genres_json"] or "[]") if summary["raw_genres_json"] and entity_type != "genre" else [],
        "plays": summary["plays"] or 0,
        "hours": round(float(summary["hours"] or 0.0), 2),
        "first_played": summary["first_played"][:10] if summary["first_played"] else None,
        "last_played": summary["last_played"][:10] if summary["last_played"] else None,
        # Kept as peak_month for backward compatibility; peak_label carries the formatted bucket label
        "peak_month": peak["bucket_key"] if peak else None,
        "peak_label": peak["label"] if peak else None,
        "peak_month_plays": peak["plays"] if peak else 0,
        "skip_rate": skip_rate,
        "shuffle_rate": round(float(summary["shuffle_rate"] or 0.0), 3),
        "timeline_granularity": timeline_granularity,
        "timeline": timeline,
        "children_type": children_type,
        "top_children": top_children,
        "neighbors": neighbors,
    }


def get_entity_timeline_slice(
    f: FilterParams,
    entity_type: str,
    key: str,
    slice_start: str,
    slice_end: str,
    include_timeline: bool = True,
) -> Dict[str, Any]:
    """Compute KPIs, top children, and auto-refined linear timeline for a local Timeline Slice."""
    entity_type, cond, cond_params = _entity_sql_condition(entity_type, key)

    s_start = _parse_iso_date(slice_start)
    s_end = _parse_iso_date(slice_end)
    if not s_start or not s_end:
        return _empty_timeline_slice(entity_type, key, slice_start, slice_end, "month")

    if s_start > s_end:
        s_start, s_end = s_end, s_start

    # Clip the local Timeline Slice to the active Global Filter bounds
    f_start = _parse_iso_date(f.start_date)
    f_end = _parse_iso_date(f.end_date)
    eff_start = max(s_start, f_start) if f_start else s_start
    eff_end = min(s_end, f_end) if f_end else s_end

    if eff_start > eff_end:
        return _empty_timeline_slice(entity_type, key, eff_start.isoformat(), eff_end.isoformat(), "day")

    scoped_f = FilterParams(
        dataset_id=f.dataset_id,
        start_date=eff_start.isoformat(),
        end_date=eff_end.isoformat(),
        min_seconds=f.min_seconds,
        include_skipped=f.include_skipped,
        shuffle_mode=f.shuffle_mode,
        media_types=list(f.media_types),
        broad_genre=f.broad_genre,
    )
    where_sql, params, _ = build_where_clause(scoped_f, include_genre_filter=False)
    skip_where, skip_params, _ = build_where_clause(
        scoped_f, include_skip_filter=False, include_min_ms=False, include_genre_filter=False
    )
    join_sql = artist_meta_joins("s.artist_key")

    with db_session() as conn:
        summary = conn.execute(
            f"""
            SELECT
                COUNT(*) AS plays,
                COALESCE(SUM(s.ms_played), 0) / 3600000.0 AS hours,
                AVG(s.shuffle) AS shuffle_rate
            FROM streams s {join_sql}
            WHERE {where_sql} AND {cond}
            """,
            params + cond_params,
        ).fetchone()

        skip_rate = _query_entity_skip_rate(
            conn,
            skip_where=skip_where,
            join_sql=join_sql,
            cond=cond,
            params=skip_params + cond_params,
        )

        granularity, timeline = _build_linear_entity_timeline(
            conn,
            where_sql=where_sql,
            join_sql=join_sql,
            cond=cond,
            params=params + cond_params,
            span_start=eff_start,
            span_end=eff_end,
            clip_start=eff_start,
            clip_end=eff_end,
        )

        children_type, top_children = _query_entity_top_children(
            conn,
            entity_type=entity_type,
            where_sql=where_sql,
            join_sql=join_sql,
            cond=cond,
            params=params + cond_params,
        )

    peak = _find_peak_bucket(timeline)

    return {
        "entity_type": entity_type,
        "key": key,
        "slice_start": eff_start.isoformat(),
        "slice_end": eff_end.isoformat(),
        "granularity": granularity,
        "plays": summary["plays"] or 0,
        "hours": round(float(summary["hours"] or 0.0), 2),
        "skip_rate": skip_rate,
        "shuffle_rate": round(float(summary["shuffle_rate"] or 0.0), 3),
        "peak_key": peak["bucket_key"] if peak else None,
        "peak_label": peak["label"] if peak else None,
        "peak_plays": peak["plays"] if peak else 0,
        "children_type": children_type,
        "top_children": top_children,
        "timeline": timeline if include_timeline else [],
    }


_MONTH_NAMES = [
    "",
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
]
_MONTH_SHORT = [
    "",
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
]


def _format_period_labels(bucket: str, granularity: str) -> Tuple[str, str, int]:
    """Return (label, short_label, year) for a period bucket."""
    year = int(bucket[:4])
    short_year = bucket[2:4]
    if granularity == "year":
        return bucket, bucket, year
    if granularity == "quarter":
        q = bucket.split("-")[1]
        return f"{q} {year}", f"{q} '{short_year}", year
    # month: YYYY-MM
    month_num = int(bucket[5:7])
    return f"{_MONTH_NAMES[month_num]} {year}", f"{_MONTH_SHORT[month_num]} '{short_year}", year


def get_time_machine(
    f: FilterParams,
    granularity: str = "month",
    metric: str = "hours",
    entity: str = "track",
) -> Dict[str, Any]:
    """Return chronological non-empty Period Cards with each period's #1 track, artist, or genre and #2-#5 runners-up."""
    where_sql, params, needs_join = build_where_clause(f)
    # Require a valid track_key so unnamed/corrupt rows don't pollute top items
    full_where = f"{where_sql} AND s.track_key IS NOT NULL AND s.track_key != ''"
    s_join = artist_meta_joins("s.artist_key") if needs_join else ""
    p_genre = am_expr("primary_broad_genre")

    with db_session() as conn:
        rows = conn.execute(
            f"""
            WITH agg AS (
                SELECT
                    s.year_month,
                    s.track_key,
                    MAX(s.track_name) AS track_name,
                    MAX(s.artist_name) AS artist_name,
                    MAX(s.artist_key) AS artist_key,
                    MAX(s.album_name) AS album_name,
                    MAX(s.track_id) AS track_id,
                    COUNT(*) AS plays,
                    SUM(s.ms_played) AS total_ms
                FROM streams s
                {s_join}
                WHERE {full_where}
                GROUP BY s.year_month, s.track_key
            )
            SELECT
                agg.year_month,
                agg.track_key,
                agg.track_name,
                agg.artist_name,
                agg.artist_key,
                agg.album_name,
                agg.track_id,
                agg.plays,
                agg.total_ms,
                {p_genre} AS primary_genre
            FROM agg
            {artist_meta_joins("agg.artist_key")}
            """,
            params,
        ).fetchall()

    # Roll up monthly rows into the requested granularity bucket (month / quarter / year)
    bucket_items: Dict[str, Dict[str, Dict[str, Any]]] = defaultdict(dict)
    bucket_totals_ms: Dict[str, int] = defaultdict(int)
    bucket_totals_plays: Dict[str, int] = defaultdict(int)
    bucket_genres: Dict[str, Counter] = defaultdict(Counter)

    for r in rows:
        bucket = _bucket_period(r["year_month"], granularity)
        plays = int(r["plays"] or 0)
        total_ms = int(r["total_ms"] or 0)
        if plays <= 0:
            continue

        bucket_totals_ms[bucket] += total_ms
        bucket_totals_plays[bucket] += plays

        genre = (r["primary_genre"] or "").strip()
        weight = float(total_ms) if metric == "hours" else float(plays)
        if genre:
            bucket_genres[bucket][genre] += weight

        track_name = r["track_name"] or r["track_key"]
        artist_name = r["artist_name"] or "Unknown Artist"
        album_name = r["album_name"] or ""

        if entity == "artist":
            item_key = (r["artist_key"] or "").strip()
            if not item_key:
                continue
            item_name = artist_name
            item_subtitle = genre or "Artist"
        elif entity == "genre":
            if not genre:
                continue
            item_key = genre
            item_name = genre
            item_subtitle = artist_name
        else:
            item_key = r["track_key"]
            item_name = track_name
            item_subtitle = artist_name

        track_img = build_artwork_url("track", track_name, artist_name)
        artist_img = build_artwork_url("artist", artist_name)
        cover_img = track_img or artist_img

        entry = bucket_items[bucket].get(item_key)
        if entry is None:
            bucket_items[bucket][item_key] = {
                "entity_type": entity,
                "key": item_key,
                "name": item_name,
                "subtitle": item_subtitle,
                "track_key": r["track_key"],
                "track_id": r["track_id"],
                "track_name": track_name,
                "artist_name": artist_name,
                "artist_key": r["artist_key"],
                "album_name": album_name,
                "plays": plays,
                "total_ms": total_ms,
                "album_image_url": track_img,
                "artist_image_url": artist_img,
                "image_url": cover_img,
                "primary_genre": genre or "Unclassified",
                # Best representative track in this bucket (used for Audio Preview & subtitle context)
                "_best_track_score": weight,
                "_best_track_key": r["track_key"],
                "_best_track_name": track_name,
                "_best_artist_name": artist_name,
                "_best_album_name": album_name,
            }
        else:
            entry["plays"] += plays
            entry["total_ms"] += total_ms
            if weight > entry["_best_track_score"]:
                entry["_best_track_score"] = weight
                entry["_best_track_key"] = r["track_key"]
                entry["_best_track_name"] = track_name
                entry["_best_artist_name"] = artist_name
                entry["_best_album_name"] = album_name
                entry["track_key"] = r["track_key"]
                entry["track_id"] = r["track_id"]
                entry["track_name"] = track_name
                entry["artist_name"] = artist_name
                entry["artist_key"] = r["artist_key"]
                entry["album_name"] = album_name
                entry["album_image_url"] = track_img
                entry["artist_image_url"] = artist_img
                entry["image_url"] = cover_img
            elif r["track_key"] == entry["_best_track_key"]:
                if not entry["track_id"] and r["track_id"]:
                    entry["track_id"] = r["track_id"]

    sorted_buckets = sorted(bucket_items.keys())
    periods: List[Dict[str, Any]] = []
    prev_top_key: Optional[str] = None
    streak_count = 0

    for bucket in sorted_buckets:
        items_list = list(bucket_items[bucket].values())
        if not items_list:
            continue

        if metric == "plays":
            items_list.sort(key=lambda t: (-t["plays"], -t["total_ms"], t["key"]))
        else:
            items_list.sort(key=lambda t: (-t["total_ms"], -t["plays"], t["key"]))

        top = items_list[0]
        if top["key"] == prev_top_key:
            streak_count += 1
        else:
            prev_top_key = top["key"]
            streak_count = 1

        total_ms = bucket_totals_ms[bucket]
        total_plays = bucket_totals_plays[bucket]
        if metric == "plays":
            share_pct = round((top["plays"] / total_plays) * 100.0, 1) if total_plays > 0 else 0.0
        else:
            share_pct = round((top["total_ms"] / total_ms) * 100.0, 1) if total_ms > 0 else 0.0

        top_genre = (
            top["name"]
            if entity == "genre"
            else (
                bucket_genres[bucket].most_common(1)[0][0]
                if bucket_genres[bucket]
                else (top["primary_genre"] if top["primary_genre"] != "Unclassified" else None)
            )
        )

        def _serialize_item(t: Dict[str, Any]) -> Dict[str, Any]:
            if entity == "artist":
                subtitle = f"Top track: {t['_best_track_name']}"
                secondary = ""
            elif entity == "genre":
                subtitle = f"Led by {t['_best_artist_name']}"
                secondary = t["_best_track_name"]
            else:
                subtitle = t["artist_name"]
                secondary = t["album_name"]

            return {
                "entity_type": entity,
                "key": t["key"],
                "name": t["name"],
                "subtitle": subtitle,
                "secondary_label": secondary,
                # Track-compat fields (also carry representative track for artist/genre Audio Preview)
                "track_key": t["_best_track_key"],
                "track_id": t["track_id"],
                "track_name": t["_best_track_name"],
                "artist_name": t["_best_artist_name"],
                "artist_key": t["artist_key"],
                "album_name": t["_best_album_name"],
                "hours": round(t["total_ms"] / 3_600_000.0, 2),
                "plays": t["plays"],
                "album_image_url": t["album_image_url"],
                "artist_image_url": t["artist_image_url"],
                "image_url": t["image_url"],
            }

        label, short_label, year = _format_period_labels(bucket, granularity)
        runners_up = [
            {
                "rank": idx + 2,
                **_serialize_item(t),
            }
            for idx, t in enumerate(items_list[1:5])
        ]

        top_serialized = {
            **_serialize_item(top),
            "share_pct": share_pct,
            "primary_genre": top["primary_genre"],
        }

        periods.append(
            {
                "period": bucket,
                "label": label,
                "short_label": short_label,
                "year": year,
                "period_total_hours": round(total_ms / 3_600_000.0, 2),
                "period_total_plays": total_plays,
                "top_genre": top_genre,
                "streak_count": streak_count,
                "top_item": top_serialized,
                "top_track": top_serialized,
                "runners_up": runners_up,
            }
        )

    return {
        "entity": entity,
        "granularity": granularity,
        "metric": metric,
        "total_periods": len(periods),
        "periods": periods,
    }


def hydrate_overview_deezer_popularity(payload: Dict[str, Any]) -> Dict[str, Any]:
    """Overlay strictly ephemeral in-memory Deezer popularity onto a cached overview payload.

    Never mutates the cached dict and never writes Deezer scores to SQLite analytics_cache.
    """
    out = {k: v for k, v in payload.items() if k != "_ephemeral_pop_seed"}
    seed = payload.get("_ephemeral_pop_seed")
    if not isinstance(seed, dict):
        return out

    seed_artists = seed.get("artists") or []
    pairs = [(a["artist_key"], a["name"]) for a in seed_artists if a.get("artist_key") and a.get("name")]
    if not pairs:
        return out

    deezer_pops = resolve_ephemeral_deezer_popularity(pairs, max_lookups=80)
    if not deezer_pops:
        return out

    weighted = [
        {**a, "popularity": deezer_pops.get(a["artist_key"])}
        for a in seed_artists
    ]
    uniq = compute_uniqueness_profile(
        weighted,
        seed.get("genre_hours") or [],
        total_weight=seed.get("total_weight"),
    )
    if seed.get("total_artists"):
        uniq["total_artists"] = int(seed["total_artists"])

    kpis = dict(out.get("kpis") or {})
    kpis.update({
        "uniqueness_score": uniq["uniqueness_score"],
        "uniqueness_label": uniq["uniqueness_label"],
        "obscurity_score": uniq["obscurity_score"],
        "genre_diversity_score": uniq["genre_diversity_score"],
        "avg_popularity": uniq["avg_popularity"],
        "popularity_coverage_ratio": uniq["coverage_ratio"],
        "popularity_source": "deezer",
    })
    out["kpis"] = kpis
    out["uniqueness"] = uniq
    return out


def hydrate_entity_detail_deezer_popularity(payload: Dict[str, Any]) -> Dict[str, Any]:
    """Overlay strictly ephemeral in-memory Deezer popularity onto a cached entity detail payload."""
    out = {k: v for k, v in payload.items() if k != "_ephemeral_pop_artist"}
    artist_meta = payload.get("_ephemeral_pop_artist")
    if not isinstance(artist_meta, dict):
        return out
    ak = artist_meta.get("artist_key")
    aname = artist_meta.get("artist_name")
    if not ak or not aname:
        return out
    dz = resolve_ephemeral_deezer_popularity([(ak, aname)], max_lookups=1)
    if ak in dz:
        out["popularity"] = dz[ak]
    return out


def _escape_like(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _search_rank_key(name: str, q_lower: str, plays: int) -> Tuple[int, int, str]:
    n_low = name.strip().lower()
    if n_low == q_lower:
        tier = 0
    elif n_low.startswith(q_lower):
        tier = 1
    else:
        tier = 2
    return (tier, -plays, n_low)


def search_entities(
    dataset_id: int,
    q: str,
    entity_type: str = "all",
    limit: int = 6,
) -> Dict[str, Any]:
    """Search artists, tracks, albums, and genres across all dates in a dataset."""
    query = (q or "").strip()
    empty = {
        "query": query,
        "artists": [],
        "tracks": [],
        "albums": [],
        "genres": [],
    }
    if not query:
        return empty

    q_lower = query.lower()
    escaped = _escape_like(q_lower)
    contains_pat = f"%{escaped}%"
    prefix_pat = f"{escaped}%"
    want_all = entity_type == "all"
    lim = max(1, min(25, int(limit)))

    artists_out: List[Dict[str, Any]] = []
    tracks_out: List[Dict[str, Any]] = []
    albums_out: List[Dict[str, Any]] = []
    genres_out: List[Dict[str, Any]] = []

    with db_session() as conn:
        if want_all or entity_type == "artist":
            p_genre = am_expr("primary_broad_genre")
            join_sql = artist_meta_joins("a.artist_key")
            rows = conn.execute(
                f"""
                WITH a AS (
                    SELECT
                        s.artist_key,
                        MAX(s.artist_name) AS artist_name,
                        COUNT(*) AS plays,
                        COALESCE(SUM(s.ms_played), 0) / 3600000.0 AS hours
                    FROM streams s
                    WHERE s.dataset_id = ? AND s.media_type = 'music'
                      AND s.artist_key IS NOT NULL
                      AND (LOWER(s.artist_name) LIKE ? ESCAPE '\\' OR s.artist_key LIKE ? ESCAPE '\\')
                    GROUP BY s.artist_key
                )
                SELECT
                    a.artist_key,
                    a.artist_name,
                    a.plays,
                    a.hours,
                    {p_genre} AS primary_genre
                FROM a
                {join_sql}
                ORDER BY
                    CASE
                        WHEN LOWER(a.artist_name) = ? THEN 0
                        WHEN LOWER(a.artist_name) LIKE ? ESCAPE '\\' THEN 1
                        ELSE 2
                    END ASC,
                    a.plays DESC,
                    LOWER(a.artist_name) ASC
                LIMIT ?
                """,
                (dataset_id, contains_pat, contains_pat, q_lower, prefix_pat, lim),
            ).fetchall()
            for r in rows:
                name = r["artist_name"] or r["artist_key"]
                artists_out.append({
                    "type": "artist",
                    "key": r["artist_key"],
                    "name": name,
                    "subtitle": r["primary_genre"] or "Artist",
                    "plays": int(r["plays"] or 0),
                    "hours": round(float(r["hours"] or 0.0), 2),
                    "image_url": build_artwork_url("artist", name),
                })

        if want_all or entity_type == "track":
            rows = conn.execute(
                """
                SELECT
                    s.track_key,
                    MAX(s.track_name) AS track_name,
                    MAX(s.artist_name) AS artist_name,
                    COUNT(*) AS plays,
                    COALESCE(SUM(s.ms_played), 0) / 3600000.0 AS hours
                FROM streams s
                WHERE s.dataset_id = ? AND s.media_type = 'music'
                  AND s.track_key IS NOT NULL
                  AND LOWER(s.track_name) LIKE ? ESCAPE '\\'
                GROUP BY s.track_key
                ORDER BY
                    CASE
                        WHEN LOWER(MAX(s.track_name)) = ? THEN 0
                        WHEN LOWER(MAX(s.track_name)) LIKE ? ESCAPE '\\' THEN 1
                        ELSE 2
                    END ASC,
                    plays DESC,
                    LOWER(MAX(s.track_name)) ASC
                LIMIT ?
                """,
                (dataset_id, contains_pat, q_lower, prefix_pat, lim),
            ).fetchall()
            for r in rows:
                tname = r["track_name"] or r["track_key"]
                aname = r["artist_name"] or ""
                tracks_out.append({
                    "type": "track",
                    "key": r["track_key"],
                    "name": tname,
                    "subtitle": aname,
                    "plays": int(r["plays"] or 0),
                    "hours": round(float(r["hours"] or 0.0), 2),
                    "image_url": build_artwork_url("track", tname, aname),
                })

        if want_all or entity_type == "album":
            rows = conn.execute(
                """
                SELECT
                    s.album_key,
                    MAX(s.album_name) AS album_name,
                    MAX(s.artist_name) AS artist_name,
                    COUNT(*) AS plays,
                    COALESCE(SUM(s.ms_played), 0) / 3600000.0 AS hours
                FROM streams s
                WHERE s.dataset_id = ? AND s.media_type = 'music'
                  AND s.album_key IS NOT NULL
                  AND LOWER(s.album_name) LIKE ? ESCAPE '\\'
                GROUP BY s.album_key
                ORDER BY
                    CASE
                        WHEN LOWER(MAX(s.album_name)) = ? THEN 0
                        WHEN LOWER(MAX(s.album_name)) LIKE ? ESCAPE '\\' THEN 1
                        ELSE 2
                    END ASC,
                    plays DESC,
                    LOWER(MAX(s.album_name)) ASC
                LIMIT ?
                """,
                (dataset_id, contains_pat, q_lower, prefix_pat, lim),
            ).fetchall()
            for r in rows:
                alname = r["album_name"] or r["album_key"]
                aname = r["artist_name"] or ""
                albums_out.append({
                    "type": "album",
                    "key": r["album_key"],
                    "name": alname,
                    "subtitle": aname,
                    "plays": int(r["plays"] or 0),
                    "hours": round(float(r["hours"] or 0.0), 2),
                    "image_url": build_artwork_url("album", alname, aname),
                })

        if want_all or entity_type == "genre":
            artist_rows = conn.execute(
                """
                SELECT s.artist_key, COUNT(*) AS plays, COALESCE(SUM(s.ms_played), 0) AS ms_total
                FROM streams s
                WHERE s.dataset_id = ? AND s.media_type = 'music' AND s.artist_key IS NOT NULL
                GROUP BY s.artist_key
                """,
                (dataset_id,),
            ).fetchall()
            artist_stats = {r["artist_key"]: (int(r["plays"] or 0), int(r["ms_total"] or 0)) for r in artist_rows}
            resolved = resolve_artists(conn, artist_stats.keys())

            # Deduplicate genre labels case-insensitively (preferring broad genre casing when both exist)
            genre_plays: Dict[str, int] = defaultdict(int)
            genre_ms: Dict[str, int] = defaultdict(int)
            genre_display: Dict[str, str] = {}
            genre_is_broad: Dict[str, bool] = {}

            for ak, (plays_c, ms_c) in artist_stats.items():
                meta = resolved.get(ak)
                if not meta:
                    continue
                seen_for_artist: set = set()
                broad_list = []
                if meta.get("primary_broad_genre"):
                    broad_list.append(meta["primary_broad_genre"])
                for bg in meta.get("broad_genres") or []:
                    if bg not in broad_list:
                        broad_list.append(bg)
                for g in broad_list:
                    g_low = g.strip().lower()
                    if not g_low or g_low in seen_for_artist:
                        continue
                    seen_for_artist.add(g_low)
                    genre_display[g_low] = g.strip()
                    genre_is_broad[g_low] = True
                    genre_plays[g_low] += plays_c
                    genre_ms[g_low] += ms_c
                for rg in meta.get("raw_genres") or []:
                    g_low = rg.strip().lower()
                    if not g_low or g_low in seen_for_artist:
                        continue
                    seen_for_artist.add(g_low)
                    if g_low not in genre_display:
                        genre_display[g_low] = rg.strip()
                        genre_is_broad[g_low] = False
                    genre_plays[g_low] += plays_c
                    genre_ms[g_low] += ms_c

            matched_genres = [
                (g_low, genre_display[g_low], genre_plays[g_low], genre_ms[g_low], genre_is_broad.get(g_low, False))
                for g_low in genre_plays
                if q_lower in g_low
            ]
            matched_genres.sort(key=lambda item: _search_rank_key(item[1], q_lower, item[2]))
            for _g_low, disp, plays_c, ms_c, is_broad in matched_genres[:lim]:
                genres_out.append({
                    "type": "genre",
                    "key": disp,
                    "name": disp,
                    "subtitle": "Broad Genre" if is_broad else "Genre",
                    "plays": plays_c,
                    "hours": round(ms_c / 3600000.0, 2),
                    "image_url": None,
                })

    return {
        "query": query,
        "artists": artists_out,
        "tracks": tracks_out,
        "albums": albums_out,
        "genres": genres_out,
    }

