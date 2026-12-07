import json
import os
import threading
import time
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

import httpx

from .auth import is_hosted_mode
from .cache import analytics_cache
from .db import am_expr, artist_meta_joins, db_session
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
from .taxonomy import classify_artist_genres, load_overrides

SETTING_KEYS = ("spotify_client_id", "spotify_client_secret", "lastfm_api_key")
ENV_SETTING_MAP = {
    "spotify_client_id": "SPOTIFY_CLIENT_ID",
    "lastfm_api_key": "LASTFM_API_KEY",
}
USER_AGENT = "SoundWeave/1.0 (open music analytics; https://github.com/soundweave)"
OPEN_PROVIDERS = ("musicbrainz", "listenbrainz")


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
    """Open-only batch enrichment (MusicBrainz + ListenBrainz CC0) writing strictly to Runtime Cache."""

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
            tm = conn.execute("SELECT COUNT(*) AS enriched_tracks FROM rtcache.track_metadata").fetchone()
        snap["cache"] = {
            "total_artists": am["total_artists"] or 0,
            "tagged_artists": am["tagged_artists"] or 0,
            "artists_with_art": 0,
            "scored_artists": am["scored_artists"] or 0,
            "enriched_tracks": tm["enriched_tracks"] or 0,
            "open_catalog_artists": cat_count or 0,
            "runtime_cached_artists": rt_count or 0,
        }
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
        dataset_id: int,
        providers: Optional[List[str]] = None,
        max_artists: int = 150,
        max_tracks: int = 300,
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
                args=(listener_id, is_admin, stop_event, dataset_id, selected, max_artists, max_tracks),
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
        dataset_id: int,
        providers: List[str],
        max_artists: int,
        max_tracks: int,
    ) -> None:
        with listener_scope_context(listener_id, is_admin=is_admin):
            self._run_worker(
                dataset_id,
                providers,
                max_artists,
                max_tracks,
                stop_event=stop_event,
            )

    def _run_worker(
        self,
        dataset_id: int,
        providers: List[str],
        max_artists: int,
        max_tracks: int,
        stop_event: Optional[threading.Event] = None,
    ) -> None:
        if stop_event is None:
            scope = get_current_listener_scope()
            with self._lock:
                stop_event = self._scope_stop_event_unlocked(scope)
        active_providers = {p for p in providers if p in OPEN_PROVIDERS}
        # Shared Runtime Cache rows store pure open taxonomy only; personal overrides layer via main.artist_genre_overrides (ADR-0003).
        overrides = _EMPTY_OVERRIDES
        enriched_artists = 0
        enriched_tracks = 0
        errors: List[str] = []

        p_genre = am_expr("primary_broad_genre")
        a_mbid = am_expr("mbid")
        a_pop = am_expr("popularity")

        try:
            with httpx.Client(
                headers={"User-Agent": USER_AGENT, "Accept": "application/json"},
                timeout=20.0,
            ) as client:
                # ── STAGE 1: MusicBrainz artists missing from Open Catalog & Runtime Cache ──
                if not stop_event.is_set() and "musicbrainz" in active_providers:
                    with db_session() as conn:
                        targets = conn.execute(
                            f"""
                            WITH ds_artists AS (
                                SELECT s.artist_key, MAX(s.artist_name) AS artist_name, COUNT(s.id) AS plays
                                FROM streams s
                                WHERE s.dataset_id = ? AND s.media_type = 'music' AND s.artist_key IS NOT NULL
                                GROUP BY s.artist_key
                            )
                            SELECT a.artist_key, a.artist_name, a.plays
                            FROM ds_artists a
                            {artist_meta_joins("a.artist_key")}
                            WHERE (({p_genre} IS NULL OR {p_genre} = '') OR {a_mbid} IS NULL)
                              AND (am_rt.source IS NULL OR am_rt.source NOT LIKE '%musicbrainz%')
                              AND am_ca.artist_key IS NULL AND am_caf.artist_key IS NULL
                            ORDER BY a.plays DESC
                            LIMIT ?
                            """,
                            (dataset_id, max_artists),
                        ).fetchall()

                    self._update(
                        stage="musicbrainz_artists",
                        processed=0,
                        total=len(targets),
                        message=f"Enriching top {len(targets)} unseeded artists via MusicBrainz (CC0, 1 req/sec)...",
                    )

                    for idx, r in enumerate(targets, 1):
                        if stop_event.is_set():
                            break
                        try:
                            resp = client.get(
                                "https://musicbrainz.org/ws/2/artist/",
                                params={
                                    "query": f'artist:"{r["artist_name"]}"',
                                    "fmt": "json",
                                    "limit": 3,
                                },
                            )
                            if resp.status_code == 200:
                                artists = resp.json().get("artists") or []
                                chosen = None
                                target_low = r["artist_name"].strip().lower()
                                for cand in artists:
                                    if (cand.get("name") or "").strip().lower() == target_low:
                                        chosen = cand
                                        break
                                if not chosen and artists and int(artists[0].get("score", 0)) >= 90:
                                    chosen = artists[0]

                                mbid = chosen.get("id") if chosen else None
                                tag_names: List[str] = []
                                artist_type = origin = active_years = disambiguation = None
                                if chosen:
                                    tags = chosen.get("tags") or []
                                    tags_sorted = sorted(tags, key=lambda t: -int(t.get("count", 0) or 0))
                                    tag_names = [t.get("name", "") for t in tags_sorted[:10]]
                                    artist_type, origin, active_years, disambiguation = _extract_mb_bio(chosen)

                                cleaned, broads, primary = classify_artist_genres(r["artist_key"], tag_names, overrides)
                                now_iso = datetime.now(timezone.utc).isoformat()
                                with db_session() as conn:
                                    conn.execute(
                                        """
                                        INSERT INTO rtcache.rt_artist_metadata (
                                            artist_key, artist_name, mbid, raw_genres_json, broad_genres_json,
                                            primary_broad_genre, artist_type, origin, active_years,
                                            disambiguation, source, enriched_at
                                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'musicbrainz', ?)
                                        ON CONFLICT(artist_key) DO UPDATE SET
                                            mbid = COALESCE(excluded.mbid, rt_artist_metadata.mbid),
                                            raw_genres_json = excluded.raw_genres_json,
                                            broad_genres_json = excluded.broad_genres_json,
                                            primary_broad_genre = excluded.primary_broad_genre,
                                            artist_type = COALESCE(excluded.artist_type, rt_artist_metadata.artist_type),
                                            origin = COALESCE(excluded.origin, rt_artist_metadata.origin),
                                            active_years = COALESCE(excluded.active_years, rt_artist_metadata.active_years),
                                            disambiguation = COALESCE(excluded.disambiguation, rt_artist_metadata.disambiguation),
                                            source = CASE
                                                WHEN rt_artist_metadata.source IS NULL OR rt_artist_metadata.source = '' THEN 'musicbrainz'
                                                WHEN rt_artist_metadata.source LIKE '%musicbrainz%' THEN rt_artist_metadata.source
                                                ELSE rt_artist_metadata.source || '+musicbrainz'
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
                                            now_iso,
                                        ),
                                    )
                                if primary or mbid:
                                    enriched_artists += 1
                            elif resp.status_code == 503:
                                time.sleep(2.5)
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
                if not stop_event.is_set() and "listenbrainz" in active_providers:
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
                        for mbid, (pop, users) in pop_results.items():
                            ak, aname = mbid_map[mbid]
                            upserts.append((ak, aname, mbid, pop, users, "listenbrainz", now_iso))

                        if upserts:
                            with db_session() as conn:
                                conn.executemany(
                                    """
                                    INSERT INTO rtcache.rt_artist_metadata (
                                        artist_key, artist_name, mbid, popularity, lb_listeners, source, enriched_at
                                    ) VALUES (?, ?, ?, ?, ?, ?, ?)
                                    ON CONFLICT(artist_key) DO UPDATE SET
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
                            enriched_artists += len(upserts)
                        self._update(
                            processed=len(pop_targets),
                            enriched_artists=enriched_artists,
                            message=f"ListenBrainz popularity scored {len(upserts)}/{len(pop_targets)} artists.",
                        )

                # ── STAGE 3: MusicBrainz + ListenBrainz Tracks (release year, duration, track popularity) ──
                if not stop_event.is_set() and "musicbrainz" in active_providers and max_tracks > 0:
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
                            resp = client.get(
                                "https://musicbrainz.org/ws/2/recording/",
                                params={
                                    "query": f'recording:"{t_name}" AND artist:"{a_name}"',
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
                            elif resp.status_code == 503:
                                time.sleep(2.5)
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

            if enriched_artists > 0 or enriched_tracks > 0:
                analytics_cache.bump_data_version(clear_disk=True)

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
            if enriched_artists > 0 or enriched_tracks > 0:
                analytics_cache.bump_data_version(clear_disk=True)
            self._update(
                running=False,
                status="error",
                message=f"Enrichment failed: {exc}",
                finished_at=datetime.now(timezone.utc).isoformat(),
            )


enrichment_manager = EnrichmentManager()
