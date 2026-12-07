import json
import os
import re
import threading
import time
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

import httpx

from .auth import is_hosted_mode
from .cache import analytics_cache
from .db import am_expr, artist_meta_joins, db_session, fold_artist_key as fold_key, resolve_artists
from .ingest import normalize_key
from .listener_context import (
    get_current_listener_id,
    get_current_listener_scope,
    is_current_listener_admin,
    listener_scope_context,
)
from .popularity import (
    lookup_listenbrainz_artist_popularity,
    lookup_listenbrainz_recording_popularity,
)
from .taxonomy import classify_artist_genres, reapply_taxonomy_to_db

SETTING_KEYS = ("spotify_client_id", "spotify_client_secret", "lastfm_api_key")
ENV_SETTING_MAP = {
    "spotify_client_id": "SPOTIFY_CLIENT_ID",
    "lastfm_api_key": "LASTFM_API_KEY",
}
USER_AGENT = "SoundWeave/1.0 (open music analytics; https://github.com/soundweave)"
OPEN_PROVIDERS = ("musicbrainz", "listenbrainz")
LASTFM_API_URL = "https://ws.audioscrobbler.com/2.0/"

_LUCENE_SPECIAL_RE = re.compile(r'([+\-&|!(){}\[\]^"~*?:\\/])')


def _escape_lucene(value: str) -> str:
    return _LUCENE_SPECIAL_RE.sub(r"\\\1", (value or "").strip())


def _mb_get_with_retry(
    client: httpx.Client,
    url: str,
    params: Dict[str, Any],
) -> httpx.Response:
    resp = client.get(url, params=params)
    if resp.status_code == 503:
        time.sleep(2.5)
        resp = client.get(url, params=params)
    return resp


def _extract_mb_tags(artist_obj: Dict[str, Any]) -> List[str]:
    """Extract combined official MusicBrainz genres + community tags, sorted by vote count."""
    combined: Dict[str, int] = {}
    for bucket, bonus in ((artist_obj.get("genres") or [], 1000), (artist_obj.get("tags") or [], 0)):
        for item in bucket:
            if not isinstance(item, dict):
                continue
            name = str(item.get("name") or "").strip()
            if not name:
                continue
            cnt = int(item.get("count", 0) or 0)
            score = cnt + bonus
            low = name.lower()
            if low not in combined or score > combined[low]:
                combined[low] = score
    ordered = sorted(combined.items(), key=lambda kv: -kv[1])
    return [name for name, _ in ordered[:12]]


def _choose_mb_artist(artists: List[Dict[str, Any]], artist_name: str) -> Optional[Dict[str, Any]]:
    """Select the best MusicBrainz candidate, preferring tagged exact/folded homonyms."""
    if not artists:
        return None
    target_low = artist_name.strip().lower()
    target_folded = fold_key(artist_name)

    def _tag_richness(cand: Dict[str, Any]) -> Tuple[int, int]:
        n_genres = len(cand.get("genres") or [])
        n_tags = len(cand.get("tags") or [])
        return (n_genres * 3 + n_tags, int(cand.get("score", 0) or 0))

    exact = [c for c in artists if (c.get("name") or "").strip().lower() == target_low]
    if exact:
        return max(exact, key=_tag_richness)

    folded = [
        c
        for c in artists
        if target_folded
        and (
            fold_key(c.get("name") or "") == target_folded
            or any(fold_key(al.get("name") or "") == target_folded for al in (c.get("aliases") or []) if isinstance(al, dict))
        )
    ]
    if folded:
        return max(folded, key=_tag_richness)

    if int(artists[0].get("score", 0) or 0) >= 90:
        return artists[0]
    return None


def _fetch_lastfm_artist_tags(client: httpx.Client, artist_name: str, api_key: str) -> List[str]:
    """Query Last.fm artist.getTopTags and strip self-tags and low-weight noise."""
    if not api_key or not artist_name.strip():
        return []
    try:
        resp = client.get(
            LASTFM_API_URL,
            params={
                "method": "artist.gettoptags",
                "artist": artist_name.strip(),
                "api_key": api_key,
                "autocorrect": 1,
                "format": "json",
            },
        )
        if resp.status_code != 200:
            return []
        data = resp.json()
        raw_tags = ((data.get("toptags") or {}).get("tag")) or []
        if isinstance(raw_tags, dict):
            raw_tags = [raw_tags]
        target_folded = fold_key(artist_name)
        scored: List[Tuple[int, str]] = []
        for t in raw_tags:
            if not isinstance(t, dict):
                continue
            tname = str(t.get("name") or "").strip()
            if not tname or fold_key(tname) == target_folded:
                continue
            try:
                cnt = int(t.get("count", 0) or 0)
            except (TypeError, ValueError):
                cnt = 0
            scored.append((cnt, tname))
        # Prefer tags with meaningful weight (>= 10); fall back to top tags if counts are absent
        weighted = [(c, n) for c, n in scored if c >= 10]
        chosen = weighted if weighted else scored
        chosen.sort(key=lambda pair: -pair[0])
        return [n for _, n in chosen[:12]]
    except Exception:
        return []


def _collect_live_spotify_artists(conn) -> List[Tuple[str, str, int]]:
    """Collect distinct artists from Live Spotify snapshots & recent plays, ranked by prominence."""
    scores: Dict[str, int] = {}
    names: Dict[str, str] = {}

    rows = conn.execute(
        "SELECT payload_json FROM spotify_live_cache ORDER BY fetched_at DESC LIMIT 6"
    ).fetchall()
    window_bonus = {"short_term": 300, "medium_term": 200, "long_term": 100}
    for r in rows:
        try:
            payload = json.loads(r["payload_json"] or "{}")
        except Exception:
            continue
        top_artists = payload.get("top_artists")
        if not isinstance(top_artists, dict):
            continue
        for win, bonus in window_bonus.items():
            items = top_artists.get(win) or []
            if not isinstance(items, list):
                continue
            for idx, item in enumerate(items, 1):
                if not isinstance(item, dict):
                    continue
                aname = str(item.get("name") or "").strip()
                ak = normalize_key(aname)
                if not ak:
                    continue
                sc = bonus + max(0, 60 - idx)
                if sc > scores.get(ak, 0):
                    scores[ak] = sc
                names.setdefault(ak, aname)

    recent_rows = conn.execute(
        """
        SELECT artist_key, MAX(artist_name) AS artist_name, COUNT(*) AS plays
        FROM spotify_recent_plays
        WHERE artist_key IS NOT NULL AND artist_key != ''
        GROUP BY artist_key
        ORDER BY plays DESC
        LIMIT 200
        """
    ).fetchall()
    for r in recent_rows:
        ak = str(r["artist_key"] or "").strip()
        aname = str(r["artist_name"] or "").strip()
        if not ak or not aname:
            continue
        sc = 50 + int(r["plays"] or 0)
        if sc > scores.get(ak, 0):
            scores[ak] = sc
        names.setdefault(ak, aname)

    ordered = sorted(scores.items(), key=lambda kv: -kv[1])
    return [(ak, names[ak], sc) for ak, sc in ordered]


def get_raw_settings() -> Dict[str, str]:
    with db_session() as conn:
        rows = conn.execute("SELECT key, value FROM app_settings").fetchall()
        out = {r["key"]: r["value"] for r in rows}
    for key, env_name in ENV_SETTING_MAP.items():
        env_val = (os.environ.get(env_name) or "").strip()
        if env_val and not out.get(key):
            out[key] = env_val
    return out


def get_public_settings() -> Dict[str, Any]:
    raw = get_raw_settings()
    hide_server_previews = is_hosted_mode() and not is_current_listener_admin()
    out: Dict[str, Any] = {}
    for k in SETTING_KEYS:
        env_name = ENV_SETTING_MAP.get(k)
        env_val = (os.environ.get(env_name) or "").strip() if env_name else ""
        managed_by_server = bool(env_val)
        val = env_val if managed_by_server else raw.get(k, "")
        preview = ""
        if val and not (managed_by_server and hide_server_previews):
            preview = (val[:4] + "••••" + val[-2:]) if len(val) >= 8 else "••••"
        out[k] = {
            "configured": bool(val),
            "preview": preview,
            "managed_by_server": managed_by_server,
        }
    return out


def save_settings(updates: Dict[str, Optional[str]]) -> Dict[str, Any]:
    with db_session() as conn:
        for k in SETTING_KEYS:
            if k not in updates or updates[k] is None:
                continue
            v = updates[k].strip()
            if v == "":
                conn.execute("DELETE FROM app_settings WHERE key = ?", (k,))
            else:
                conn.execute(
                    "INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                    (k, v),
                )
    return get_public_settings()


def _extract_mb_bio(chosen: Dict[str, Any]) -> Tuple[Optional[str], Optional[str], Optional[str], Optional[str]]:
    artist_type = chosen.get("type")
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

    disambiguation = chosen.get("disambiguation") or None
    return artist_type, origin, active_years, disambiguation


def _default_enrichment_state() -> Dict[str, Any]:
    return {
        "running": False,
        "status": "idle",
        "stage": "",
        "processed": 0,
        "total": 0,
        "enriched_artists": 0,
        "enriched_tracks": 0,
        "message": "Ready to enrich missing artists & tracks via MusicBrainz + ListenBrainz.",
        "started_at": None,
        "finished_at": None,
        "dataset_id": None,
    }


_EMPTY_OVERRIDES: Dict[str, object] = {
    "tag_to_broad": {},
    "artist_overrides": {},
    "ignored_tags": [],
}


class EnrichmentManager:
    """Open-only batch enrichment (MusicBrainz + ListenBrainz CC0, plus optional Last.fm tag fallback) writing strictly to Runtime Cache."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._stop_events: Dict[str, threading.Event] = {}
        self._threads: Dict[str, threading.Thread] = {}
        self._states: Dict[str, Dict[str, Any]] = {}

    def _scope_state_unlocked(self, scope: str) -> Dict[str, Any]:
        st = self._states.get(scope)
        if st is None:
            st = _default_enrichment_state()
            self._states[scope] = st
        return st

    def _scope_stop_event_unlocked(self, scope: str) -> threading.Event:
        ev = self._stop_events.get(scope)
        if ev is None:
            ev = threading.Event()
            self._stop_events[scope] = ev
        return ev

    def status(self) -> Dict[str, Any]:
        scope = get_current_listener_scope()
        with self._lock:
            snap = dict(self._scope_state_unlocked(scope))
        p_genre = am_expr("primary_broad_genre")
        a_pop = am_expr("popularity")
        with db_session() as conn:
            am = conn.execute(
                f"""
                WITH lib_artists AS (
                    SELECT DISTINCT artist_key
                    FROM streams
                    WHERE media_type = 'music' AND artist_key IS NOT NULL
                )
                SELECT
                    COUNT(*) AS total_artists,
                    SUM(CASE WHEN {p_genre} IS NOT NULL AND {p_genre} != '' THEN 1 ELSE 0 END) AS tagged_artists,
                    SUM(CASE WHEN {a_pop} IS NOT NULL THEN 1 ELSE 0 END) AS scored_artists
                FROM lib_artists la
                {artist_meta_joins("la.artist_key")}
                """
            ).fetchone()
            cat_count = conn.execute("SELECT COUNT(*) AS c FROM catalog.catalog_artists").fetchone()["c"]
            rt_count = conn.execute("SELECT COUNT(*) AS c FROM rtcache.rt_artist_metadata").fetchone()["c"]
            untagged_attempted = conn.execute(
                """
                SELECT COUNT(*) AS c FROM rtcache.rt_artist_metadata
                WHERE (primary_broad_genre IS NULL OR primary_broad_genre = '')
                  AND source IS NOT NULL
                """
            ).fetchone()["c"]
            tm = conn.execute("SELECT COUNT(*) AS enriched_tracks FROM rtcache.track_metadata").fetchone()
        has_lastfm = bool(get_raw_settings().get("lastfm_api_key", "").strip())
        snap["cache"] = {
            "total_artists": am["total_artists"] or 0,
            "tagged_artists": am["tagged_artists"] or 0,
            "artists_with_art": 0,
            "scored_artists": am["scored_artists"] or 0,
            "enriched_tracks": tm["enriched_tracks"] or 0,
            "open_catalog_artists": cat_count or 0,
            "runtime_cached_artists": rt_count or 0,
            "untagged_attempted": untagged_attempted or 0,
        }
        snap["lastfm_fallback_available"] = has_lastfm
        snap["data_version"] = analytics_cache.get_data_version()
        return snap

    def _update(self, **kwargs: Any) -> None:
        scope = get_current_listener_scope()
        with self._lock:
            self._scope_state_unlocked(scope).update(kwargs)

    def stop(self) -> Dict[str, Any]:
        scope = get_current_listener_scope()
        with self._lock:
            self._scope_stop_event_unlocked(scope).set()
            self._scope_state_unlocked(scope).update(
                message="Stopping enrichment after current request..."
            )
        return self.status()

    def start(
        self,
        dataset_id: Optional[int] = None,
        providers: Optional[List[str]] = None,
        max_artists: int = 150,
        max_tracks: int = 300,
        retry_untagged: bool = False,
    ) -> Dict[str, Any]:
        selected = [p for p in (providers or list(OPEN_PROVIDERS)) if p in OPEN_PROVIDERS]
        if not selected:
            selected = list(OPEN_PROVIDERS)

        scope = get_current_listener_scope()
        with self._lock:
            state = self._scope_state_unlocked(scope)
            if state["running"]:
                return dict(state)
            stop_event = self._scope_stop_event_unlocked(scope)
            stop_event.clear()
            now_iso = datetime.now(timezone.utc).isoformat()
            state.update({
                "running": True,
                "status": "running",
                "stage": "initializing",
                "processed": 0,
                "total": 0,
                "enriched_artists": 0,
                "enriched_tracks": 0,
                "message": "Starting open metadata enrichment (MusicBrainz + ListenBrainz)...",
                "started_at": now_iso,
                "finished_at": None,
                "dataset_id": dataset_id,
            })

            listener_id = get_current_listener_id()
            is_admin = is_current_listener_admin()
            worker = threading.Thread(
                target=self._run_worker_in_scope,
                args=(
                    listener_id,
                    is_admin,
                    stop_event,
                    dataset_id,
                    selected,
                    max_artists,
                    max_tracks,
                    retry_untagged,
                ),
                daemon=True,
            )
            self._threads[scope] = worker
        worker.start()
        return self.status()

    def _run_worker_in_scope(
        self,
        listener_id: Optional[str],
        is_admin: bool,
        stop_event: threading.Event,
        dataset_id: Optional[int],
        providers: List[str],
        max_artists: int,
        max_tracks: int,
        retry_untagged: bool = False,
    ) -> None:
        with listener_scope_context(listener_id, is_admin=is_admin):
            self._run_worker(
                dataset_id,
                providers,
                max_artists,
                max_tracks,
                stop_event=stop_event,
                retry_untagged=retry_untagged,
            )

    def _select_stage1_targets(
        self,
        dataset_id: Optional[int],
        max_artists: int,
        retry_untagged: bool,
    ) -> List[Dict[str, Any]]:
        """Select artists needing genre/MBID enrichment, prioritizing Live Spotify artists first."""
        p_genre = am_expr("primary_broad_genre")
        a_mbid = am_expr("mbid")
        targets: List[Dict[str, Any]] = []
        seen_keys: set = set()

        with db_session() as conn:
            # 1. Live Spotify top & recent artists first
            live_candidates = _collect_live_spotify_artists(conn)
            if live_candidates:
                live_keys = [ak for ak, _, _ in live_candidates]
                resolved_live = resolve_artists(conn, live_keys)
                rt_sources: Dict[str, str] = {}
                placeholders = ",".join("?" for _ in live_keys)
                for row in conn.execute(
                    f"SELECT artist_key, source FROM rtcache.rt_artist_metadata WHERE artist_key IN ({placeholders})",
                    live_keys,
                ).fetchall():
                    rt_sources[row["artist_key"]] = row["source"] or ""

                for ak, aname, _score in live_candidates:
                    if len(targets) >= max_artists:
                        break
                    meta = resolved_live.get(ak) or {}
                    primary = meta.get("primary_broad_genre") or ""
                    mbid = meta.get("mbid") or None
                    rt_src = rt_sources.get(ak, "")
                    needs_genre = not primary
                    needs_mbid = not mbid
                    if not (needs_genre or needs_mbid):
                        continue
                    already_tried = ("musicbrainz" in rt_src) or ("lastfm" in rt_src)
                    if already_tried and not (retry_untagged and needs_genre):
                        continue
                    seen_keys.add(ak)
                    targets.append({
                        "artist_key": ak,
                        "artist_name": aname,
                        "existing_mbid": mbid,
                        "is_live": True,
                    })

            # 2. Static Export artists ordered by plays DESC (including untagged Open Catalog artists!)
            remaining = max_artists - len(targets)
            if dataset_id is not None and remaining > 0:
                if retry_untagged:
                    rt_filter = f"(am_rt.source IS NULL OR (am_rt.source NOT LIKE '%musicbrainz%' AND am_rt.source NOT LIKE '%lastfm%') OR ({p_genre} IS NULL OR {p_genre} = ''))"
                else:
                    rt_filter = "(am_rt.source IS NULL OR (am_rt.source NOT LIKE '%musicbrainz%' AND am_rt.source NOT LIKE '%lastfm%'))"

                rows = conn.execute(
                    f"""
                    WITH ds_artists AS (
                        SELECT s.artist_key, MAX(s.artist_name) AS artist_name, COUNT(s.id) AS plays
                        FROM streams s
                        WHERE s.dataset_id = ? AND s.media_type = 'music' AND s.artist_key IS NOT NULL
                        GROUP BY s.artist_key
                    )
                    SELECT a.artist_key, a.artist_name, a.plays, {a_mbid} AS existing_mbid
                    FROM ds_artists a
                    {artist_meta_joins("a.artist_key")}
                    WHERE (({p_genre} IS NULL OR {p_genre} = '') OR {a_mbid} IS NULL)
                      AND {rt_filter}
                    ORDER BY a.plays DESC
                    LIMIT ?
                    """,
                    (dataset_id, remaining + len(seen_keys)),
                ).fetchall()
                for r in rows:
                    if len(targets) >= max_artists:
                        break
                    ak = r["artist_key"]
                    if ak in seen_keys:
                        continue
                    seen_keys.add(ak)
                    targets.append({
                        "artist_key": ak,
                        "artist_name": r["artist_name"],
                        "existing_mbid": r["existing_mbid"],
                        "is_live": False,
                    })

        return targets

    def _run_worker(
        self,
        dataset_id: Optional[int],
        providers: List[str],
        max_artists: int,
        max_tracks: int,
        stop_event: Optional[threading.Event] = None,
        retry_untagged: bool = False,
    ) -> None:
        if stop_event is None:
            scope = get_current_listener_scope()
            with self._lock:
                stop_event = self._scope_stop_event_unlocked(scope)
        active_providers = {p for p in providers if p in OPEN_PROVIDERS}
        # Shared Runtime Cache rows store pure open taxonomy only; personal overrides layer via main.artist_genre_overrides (ADR-0003).
        overrides = _EMPTY_OVERRIDES
        lastfm_api_key = get_raw_settings().get("lastfm_api_key", "").strip()
        enriched_artists = 0
        enriched_tracks = 0
        errors: List[str] = []

        a_mbid = am_expr("mbid")
        a_pop = am_expr("popularity")

        try:
            with httpx.Client(
                headers={"User-Agent": USER_AGENT, "Accept": "application/json"},
                timeout=20.0,
            ) as client:
                # ── STAGE 1: MusicBrainz (+ automatic Last.fm fallback when configured) ──
                if not stop_event.is_set() and "musicbrainz" in active_providers:
                    targets = self._select_stage1_targets(
                        dataset_id=dataset_id,
                        max_artists=max_artists,
                        retry_untagged=retry_untagged,
                    )

                    lfm_note = " + Last.fm fallback" if lastfm_api_key else ""
                    self._update(
                        stage="musicbrainz_artists",
                        processed=0,
                        total=len(targets),
                        message=f"Enriching top {len(targets)} artists via MusicBrainz{lfm_note}...",
                    )

                    for idx, r in enumerate(targets, 1):
                        if stop_event.is_set():
                            break
                        try:
                            mbid = r.get("existing_mbid") or None
                            chosen: Optional[Dict[str, Any]] = None
                            tag_names: List[str] = []
                            mb_ok = False
                            did_direct_mbid = False

                            if mbid:
                                resp = _mb_get_with_retry(
                                    client,
                                    f"https://musicbrainz.org/ws/2/artist/{mbid}",
                                    {"inc": "genres+tags", "fmt": "json"},
                                )
                                did_direct_mbid = True
                                if resp.status_code == 200:
                                    mb_ok = True
                                    chosen = resp.json()
                                    tag_names = _extract_mb_tags(chosen)
                            else:
                                escaped_name = _escape_lucene(r["artist_name"])
                                resp = _mb_get_with_retry(
                                    client,
                                    "https://musicbrainz.org/ws/2/artist/",
                                    {
                                        "query": f'artist:"{escaped_name}"',
                                        "fmt": "json",
                                        "limit": 5,
                                    },
                                )
                                if resp.status_code == 200:
                                    mb_ok = True
                                    artists = resp.json().get("artists") or []
                                    chosen = _choose_mb_artist(artists, r["artist_name"])
                                    if chosen:
                                        mbid = chosen.get("id") or mbid
                                        tag_names = _extract_mb_tags(chosen)

                            artist_type = origin = active_years = disambiguation = None
                            if chosen:
                                artist_type, origin, active_years, disambiguation = _extract_mb_bio(chosen)

                            cleaned, broads, primary = classify_artist_genres(r["artist_key"], tag_names, overrides)

                            # If search matched an MBID without genre tags, query the direct MBID endpoint for official genres
                            if mb_ok and primary is None and mbid and not did_direct_mbid and not stop_event.is_set():
                                time.sleep(1.08)
                                direct_resp = _mb_get_with_retry(
                                    client,
                                    f"https://musicbrainz.org/ws/2/artist/{mbid}",
                                    {"inc": "genres+tags", "fmt": "json"},
                                )
                                if direct_resp.status_code == 200:
                                    direct_data = direct_resp.json()
                                    direct_tags = _extract_mb_tags(direct_data)
                                    if direct_tags:
                                        merged_tags = list(dict.fromkeys(direct_tags + tag_names))
                                        cleaned, broads, primary = classify_artist_genres(
                                            r["artist_key"], merged_tags, overrides
                                        )
                                    if not artist_type:
                                        artist_type, origin, active_years, disambiguation = _extract_mb_bio(direct_data)

                            # Automatic Last.fm artist.getTopTags fallback if MusicBrainz yielded no broad genre
                            used_lastfm = False
                            if primary is None and lastfm_api_key and not stop_event.is_set():
                                lfm_tags = _fetch_lastfm_artist_tags(client, r["artist_name"], lastfm_api_key)
                                if lfm_tags:
                                    l_cleaned, l_broads, l_primary = classify_artist_genres(
                                        r["artist_key"], lfm_tags, overrides
                                    )
                                    if l_primary:
                                        cleaned, broads, primary = l_cleaned, l_broads, l_primary
                                        used_lastfm = True

                            if mb_ok or used_lastfm:
                                if primary and used_lastfm:
                                    src_label = "musicbrainz+lastfm" if mb_ok else "lastfm"
                                elif primary:
                                    src_label = "musicbrainz"
                                else:
                                    src_label = "musicbrainz_untagged"

                                now_iso = datetime.now(timezone.utc).isoformat()
                                with db_session() as conn:
                                    conn.execute(
                                        """
                                        INSERT INTO rtcache.rt_artist_metadata (
                                            artist_key, artist_name, mbid, raw_genres_json, broad_genres_json,
                                            primary_broad_genre, artist_type, origin, active_years,
                                            disambiguation, source, enriched_at
                                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                                        ON CONFLICT(artist_key) DO UPDATE SET
                                            mbid = COALESCE(excluded.mbid, rt_artist_metadata.mbid),
                                            raw_genres_json = CASE
                                                WHEN excluded.primary_broad_genre IS NOT NULL THEN excluded.raw_genres_json
                                                WHEN rt_artist_metadata.primary_broad_genre IS NOT NULL THEN rt_artist_metadata.raw_genres_json
                                                ELSE excluded.raw_genres_json
                                            END,
                                            broad_genres_json = CASE
                                                WHEN excluded.primary_broad_genre IS NOT NULL THEN excluded.broad_genres_json
                                                WHEN rt_artist_metadata.primary_broad_genre IS NOT NULL THEN rt_artist_metadata.broad_genres_json
                                                ELSE excluded.broad_genres_json
                                            END,
                                            primary_broad_genre = COALESCE(excluded.primary_broad_genre, rt_artist_metadata.primary_broad_genre),
                                            artist_type = COALESCE(excluded.artist_type, rt_artist_metadata.artist_type),
                                            origin = COALESCE(excluded.origin, rt_artist_metadata.origin),
                                            active_years = COALESCE(excluded.active_years, rt_artist_metadata.active_years),
                                            disambiguation = COALESCE(excluded.disambiguation, rt_artist_metadata.disambiguation),
                                            source = CASE
                                                WHEN rt_artist_metadata.source LIKE '%listenbrainz%'
                                                 AND excluded.source NOT LIKE '%listenbrainz%'
                                                THEN excluded.source || '+listenbrainz'
                                                ELSE excluded.source
                                            END,
                                            enriched_at = excluded.enriched_at
                                        """,
                                        (
                                            r["artist_key"],
                                            r["artist_name"],
                                            mbid,
                                            json.dumps(cleaned),
                                            json.dumps(broads),
                                            primary,
                                            artist_type,
                                            origin,
                                            active_years,
                                            disambiguation,
                                            src_label,
                                            now_iso,
                                        ),
                                    )
                                if primary or (mbid and not r.get("existing_mbid")):
                                    enriched_artists += 1
                        except Exception as exc:
                            errors.append(f"MB artist {r['artist_name']}: {exc}")

                        self._update(
                            processed=idx,
                            enriched_artists=enriched_artists,
                            message=f"MusicBrainz artists: {idx}/{len(targets)} — {r['artist_name']}",
                        )
                        if idx < len(targets):
                            time.sleep(1.08)

                # ── STAGE 2: ListenBrainz CC0 Artist Popularity (batched by MBID) ──
                if not stop_event.is_set() and "listenbrainz" in active_providers and dataset_id is not None:
                    with db_session() as conn:
                        pop_targets = conn.execute(
                            f"""
                            WITH ds_artists AS (
                                SELECT s.artist_key, MAX(s.artist_name) AS artist_name, COUNT(s.id) AS plays
                                FROM streams s
                                WHERE s.dataset_id = ? AND s.media_type = 'music' AND s.artist_key IS NOT NULL
                                GROUP BY s.artist_key
                            )
                            SELECT a.artist_key, a.artist_name, {a_mbid} AS mbid
                            FROM ds_artists a
                            {artist_meta_joins("a.artist_key")}
                            WHERE {a_mbid} IS NOT NULL AND {a_mbid} != ''
                              AND {a_pop} IS NULL
                              AND (am_rt.source IS NULL OR am_rt.source NOT LIKE '%listenbrainz%')
                            ORDER BY a.plays DESC
                            LIMIT ?
                            """,
                            (dataset_id, max_artists),
                        ).fetchall()

                    if pop_targets:
                        self._update(
                            stage="listenbrainz_artists",
                            processed=0,
                            total=len(pop_targets),
                            message=f"Scoring {len(pop_targets)} artists via ListenBrainz (CC0)...",
                        )
                        mbid_map = {r["mbid"]: (r["artist_key"], r["artist_name"]) for r in pop_targets}
                        pop_results = lookup_listenbrainz_artist_popularity(client, list(mbid_map.keys()))
                        now_iso = datetime.now(timezone.utc).isoformat()
                        upserts: List[Tuple[Any, ...]] = []
                        scored_count = 0
                        for mbid, (ak, aname) in mbid_map.items():
                            if mbid in pop_results:
                                pop, users = pop_results[mbid]
                                upserts.append((ak, aname, mbid, pop, users, "listenbrainz", now_iso))
                                scored_count += 1
                            else:
                                # Record attempted with 0 listeners so Stage 2 doesn't starve on zero-listen MBIDs
                                upserts.append((ak, aname, mbid, None, 0, "listenbrainz", now_iso))

                        if upserts:
                            with db_session() as conn:
                                conn.executemany(
                                    """
                                    INSERT INTO rtcache.rt_artist_metadata (
                                        artist_key, artist_name, mbid, popularity, lb_listeners, source, enriched_at
                                    ) VALUES (?, ?, ?, ?, ?, ?, ?)
                                    ON CONFLICT(artist_key) DO UPDATE SET
                                        popularity = COALESCE(excluded.popularity, rt_artist_metadata.popularity),
                                        lb_listeners = COALESCE(excluded.lb_listeners, rt_artist_metadata.lb_listeners),
                                        source = CASE
                                            WHEN rt_artist_metadata.source IS NULL OR rt_artist_metadata.source = '' THEN 'listenbrainz'
                                            WHEN rt_artist_metadata.source LIKE '%listenbrainz%' THEN rt_artist_metadata.source
                                            ELSE rt_artist_metadata.source || '+listenbrainz'
                                        END,
                                        enriched_at = excluded.enriched_at
                                    """,
                                    upserts,
                                )
                            enriched_artists += scored_count
                        self._update(
                            processed=len(pop_targets),
                            enriched_artists=enriched_artists,
                            message=f"ListenBrainz popularity scored {scored_count}/{len(pop_targets)} artists.",
                        )

                # ── STAGE 3: MusicBrainz + ListenBrainz Tracks (release year, duration, track popularity) ──
                if not stop_event.is_set() and "musicbrainz" in active_providers and dataset_id is not None and max_tracks > 0:
                    with db_session() as conn:
                        track_rows = conn.execute(
                            """
                            SELECT s.track_id, MAX(s.track_key) AS track_key, MAX(s.artist_key) AS artist_key,
                                   MAX(s.track_name) AS track_name, MAX(s.artist_name) AS artist_name,
                                   COUNT(*) AS plays
                            FROM streams s
                            LEFT JOIN rtcache.track_metadata tm ON s.track_id = tm.track_id
                            WHERE s.dataset_id = ? AND s.media_type = 'music'
                              AND s.track_id IS NOT NULL AND tm.track_id IS NULL
                              AND s.track_name IS NOT NULL AND s.artist_name IS NOT NULL
                            GROUP BY s.track_id
                            ORDER BY plays DESC
                            LIMIT ?
                            """,
                            (dataset_id, max_tracks),
                        ).fetchall()

                    self._update(
                        stage="musicbrainz_tracks",
                        processed=0,
                        total=len(track_rows),
                        message=f"Enriching top {len(track_rows)} tracks via MusicBrainz + ListenBrainz...",
                    )

                    matched_tracks: List[Dict[str, Any]] = []
                    for idx, row_meta in enumerate(track_rows, 1):
                        if stop_event.is_set():
                            break
                        try:
                            t_name = str(row_meta["track_name"]).strip()
                            a_name = str(row_meta["artist_name"]).strip()
                            resp = _mb_get_with_retry(
                                client,
                                "https://musicbrainz.org/ws/2/recording/",
                                {
                                    "query": f'recording:"{_escape_lucene(t_name)}" AND artist:"{_escape_lucene(a_name)}"',
                                    "fmt": "json",
                                    "limit": 3,
                                },
                            )
                            if resp.status_code == 200:
                                recs = resp.json().get("recordings") or []
                                chosen = None
                                t_low = t_name.lower()
                                for cand in recs:
                                    if (cand.get("title") or "").strip().lower() == t_low:
                                        chosen = cand
                                        break
                                if not chosen and recs and int(recs[0].get("score", 0)) >= 85:
                                    chosen = recs[0]
                                if chosen:
                                    rel_date = chosen.get("first-release-date") or ""
                                    if not rel_date:
                                        dates = sorted(
                                            rel.get("date")
                                            for rel in (chosen.get("releases") or [])
                                            if isinstance(rel, dict) and rel.get("date")
                                        )
                                        rel_date = dates[0] if dates else ""
                                    rel_year = (
                                        int(rel_date[:4])
                                        if len(rel_date) >= 4 and rel_date[:4].isdigit()
                                        else None
                                    )
                                    matched_tracks.append({
                                        "track_id": row_meta["track_id"],
                                        "track_key": row_meta["track_key"],
                                        "artist_key": row_meta["artist_key"],
                                        "recording_mbid": chosen.get("id"),
                                        "duration_ms": chosen.get("length"),
                                        "release_date": rel_date or None,
                                        "release_year": rel_year,
                                    })
                        except Exception as exc:
                            errors.append(f"MB track {row_meta['track_name']}: {exc}")

                        self._update(
                            processed=idx,
                            enriched_tracks=len(matched_tracks),
                            message=f"MusicBrainz tracks: {idx}/{len(track_rows)} — {row_meta['track_name']}",
                        )
                        if idx < len(track_rows):
                            time.sleep(1.08)

                    if matched_tracks:
                        rec_pops: Dict[str, Tuple[int, int]] = {}
                        if "listenbrainz" in active_providers:
                            rec_mbids = [m["recording_mbid"] for m in matched_tracks if m.get("recording_mbid")]
                            rec_pops = lookup_listenbrainz_recording_popularity(client, rec_mbids)

                        now_iso = datetime.now(timezone.utc).isoformat()
                        track_batch = []
                        for m in matched_tracks:
                            pop_val, listens_val = rec_pops.get(m.get("recording_mbid") or "", (None, None))
                            src = "musicbrainz+listenbrainz" if pop_val is not None else "musicbrainz"
                            track_batch.append((
                                m["track_id"],
                                m["track_key"],
                                m["artist_key"],
                                m["recording_mbid"],
                                m["duration_ms"],
                                m["release_date"],
                                m["release_year"],
                                pop_val,
                                listens_val,
                                src,
                                now_iso,
                            ))
                        with db_session() as conn:
                            conn.executemany(
                                """
                                INSERT OR REPLACE INTO rtcache.track_metadata (
                                    track_id, track_key, artist_key, recording_mbid,
                                    duration_ms, release_date, release_year, popularity,
                                    lb_listens, source, enriched_at
                                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                                """,
                                track_batch,
                            )
                        enriched_tracks = len(track_batch)

            final_status = "stopped" if stop_event.is_set() else "completed"
            msg = f"Finished ({final_status}): {enriched_artists} artists & {enriched_tracks} tracks enriched."
            if errors:
                msg += " Warnings: " + "; ".join(errors[:3])
            self._update(
                running=False,
                status=final_status,
                stage="done",
                enriched_artists=enriched_artists,
                enriched_tracks=enriched_tracks,
                message=msg,
                finished_at=datetime.now(timezone.utc).isoformat(),
            )
        except Exception as exc:
            self._update(
                running=False,
                status="error",
                message=f"Enrichment failed: {exc}",
                finished_at=datetime.now(timezone.utc).isoformat(),
            )
        finally:
            if enriched_artists > 0:
                try:
                    reapply_taxonomy_to_db()
                except Exception:
                    pass
            if enriched_artists > 0 or enriched_tracks > 0:
                analytics_cache.bump_data_version(clear_disk=True)


enrichment_manager = EnrichmentManager()
