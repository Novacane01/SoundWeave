import base64
import json
import threading
import time
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

import httpx

from .cache import analytics_cache
from .db import db_session
from .popularity import lookup_deezer_artist_popularity
from .taxonomy import classify_artist_genres, load_overrides

SETTING_KEYS = ("spotify_client_id", "spotify_client_secret", "lastfm_api_key")


def get_raw_settings() -> Dict[str, str]:
    with db_session() as conn:
        rows = conn.execute("SELECT key, value FROM app_settings").fetchall()
        return {r["key"]: r["value"] for r in rows}


def get_public_settings() -> Dict[str, Any]:
    raw = get_raw_settings()
    out: Dict[str, Any] = {}
    for k in SETTING_KEYS:
        val = raw.get(k, "")
        out[k] = {
            "configured": bool(val),
            "preview": (val[:4] + "••••" + val[-2:]) if len(val) >= 8 else ("••••" if val else ""),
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


class EnrichmentManager:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._stop_event = threading.Event()
        self._thread: Optional[threading.Thread] = None
        self._state: Dict[str, Any] = {
            "running": False,
            "status": "idle",
            "stage": "",
            "processed": 0,
            "total": 0,
            "enriched_artists": 0,
            "enriched_tracks": 0,
            "message": "Ready to enrich metadata.",
            "started_at": None,
            "finished_at": None,
            "dataset_id": None,
        }

    def status(self) -> Dict[str, Any]:
        with self._lock:
            snap = dict(self._state)
        with db_session() as conn:
            am = conn.execute(
                """
                SELECT
                    COUNT(*) AS total_artists,
                    SUM(CASE WHEN primary_broad_genre IS NOT NULL AND primary_broad_genre != '' THEN 1 ELSE 0 END) AS tagged_artists,
                    SUM(CASE WHEN image_url IS NOT NULL AND image_url != '' THEN 1 ELSE 0 END) AS artists_with_art,
                    SUM(CASE WHEN popularity IS NOT NULL THEN 1 ELSE 0 END) AS scored_artists
                FROM artist_metadata
                """
            ).fetchone()
            tm = conn.execute("SELECT COUNT(*) AS enriched_tracks FROM track_metadata").fetchone()
        snap["cache"] = {
            "total_artists": am["total_artists"] or 0,
            "tagged_artists": am["tagged_artists"] or 0,
            "artists_with_art": am["artists_with_art"] or 0,
            "scored_artists": am["scored_artists"] or 0,
            "enriched_tracks": tm["enriched_tracks"] or 0,
        }
        snap["data_version"] = analytics_cache.get_data_version()
        return snap

    def _update(self, **kwargs: Any) -> None:
        with self._lock:
            self._state.update(kwargs)

    def stop(self) -> Dict[str, Any]:
        self._stop_event.set()
        self._update(message="Stopping enrichment after current request...")
        return self.status()

    def start(
        self,
        dataset_id: int,
        providers: List[str],
        max_artists: int = 150,
        max_tracks: int = 300,
    ) -> Dict[str, Any]:
        with self._lock:
            if self._state["running"]:
                return dict(self._state)
            self._stop_event.clear()
            now_iso = datetime.now(timezone.utc).isoformat()
            self._state.update({
                "running": True,
                "status": "running",
                "stage": "initializing",
                "processed": 0,
                "total": 0,
                "enriched_artists": 0,
                "enriched_tracks": 0,
                "message": "Starting hybrid enrichment...",
                "started_at": now_iso,
                "finished_at": None,
                "dataset_id": dataset_id,
            })

        self._thread = threading.Thread(
            target=self._run_worker,
            args=(dataset_id, providers, max_artists, max_tracks),
            daemon=True,
        )
        self._thread.start()
        return self.status()

    def _get_spotify_token(self, client: httpx.Client, client_id: str, client_secret: str) -> str:
        auth_b64 = base64.b64encode(f"{client_id}:{client_secret}".encode("utf-8")).decode("ascii")
        resp = client.post(
            "https://accounts.spotify.com/api/token",
            headers={"Authorization": f"Basic {auth_b64}"},
            data={"grant_type": "client_credentials"},
            timeout=20.0,
        )
        resp.raise_for_status()
        return resp.json()["access_token"]

    def _spotify_get_with_retry(
        self,
        client: httpx.Client,
        url: str,
        headers: Dict[str, str],
        params: Optional[Dict[str, Any]] = None,
    ) -> httpx.Response:
        resp = client.get(url, headers=headers, params=params)
        if resp.status_code == 429:
            wait_s = int(resp.headers.get("Retry-After", "2"))
            time.sleep(min(max(wait_s, 1), 10))
            resp = client.get(url, headers=headers, params=params)
        return resp

    def _run_worker(
        self,
        dataset_id: int,
        providers: List[str],
        max_artists: int,
        max_tracks: int,
    ) -> None:
        settings = get_raw_settings()
        overrides = load_overrides()
        enriched_artists = 0
        enriched_tracks = 0
        errors: List[str] = []

        try:
            with httpx.Client(
                headers={"User-Agent": "SpotifyStatsStudio/1.0 (local personal analytics)"},
                timeout=20.0,
            ) as client:
                # ── STAGE 1: Spotify Web API (Single-item endpoints compatible with Dev Mode) ──
                if "spotify" in providers and settings.get("spotify_client_id") and settings.get("spotify_client_secret"):
                    try:
                        self._update(stage="spotify_auth", message="Authenticating with Spotify Web API...")
                        token = self._get_spotify_token(
                            client,
                            settings["spotify_client_id"],
                            settings["spotify_client_secret"],
                        )
                        headers = {"Authorization": f"Bearer {token}"}

                        # Pick top unenriched track_ids from dataset (also include 1 representative track per top artist)
                        with db_session() as conn:
                            track_rows = conn.execute(
                                """
                                SELECT s.track_id, MAX(s.track_key) AS track_key, MAX(s.artist_key) AS artist_key,
                                       MAX(s.track_name) AS track_name, COUNT(*) AS plays
                                FROM streams s
                                LEFT JOIN track_metadata tm ON s.track_id = tm.track_id
                                WHERE s.dataset_id = ? AND s.media_type = 'music'
                                  AND s.track_id IS NOT NULL AND tm.track_id IS NULL
                                GROUP BY s.track_id
                                ORDER BY plays DESC
                                LIMIT ?
                                """,
                                (dataset_id, max_tracks),
                            ).fetchall()

                        self._update(
                            stage="spotify_tracks",
                            processed=0,
                            total=len(track_rows),
                            message=f"Fetching Spotify track art, durations & release years ({len(track_rows)} tracks)...",
                        )

                        pending_tracks: List[tuple] = []
                        pending_artist_links: List[tuple] = []
                        consecutive_errors = 0

                        for idx, row_meta in enumerate(track_rows, 1):
                            if self._stop_event.is_set():
                                break
                            resp = self._spotify_get_with_retry(
                                client,
                                f"https://api.spotify.com/v1/tracks/{row_meta['track_id']}",
                                headers=headers,
                            )
                            if resp.status_code == 401:
                                token = self._get_spotify_token(
                                    client,
                                    settings["spotify_client_id"],
                                    settings["spotify_client_secret"],
                                )
                                headers = {"Authorization": f"Bearer {token}"}
                                resp = self._spotify_get_with_retry(
                                    client,
                                    f"https://api.spotify.com/v1/tracks/{row_meta['track_id']}",
                                    headers=headers,
                                )

                            if resp.status_code == 200:
                                consecutive_errors = 0
                                t = resp.json()
                                album = t.get("album") or {}
                                imgs = album.get("images") or []
                                img_url = imgs[1]["url"] if len(imgs) > 1 else (imgs[0]["url"] if imgs else None)
                                rel_date = album.get("release_date") or ""
                                rel_year = int(rel_date[:4]) if len(rel_date) >= 4 and rel_date[:4].isdigit() else None
                                artists = t.get("artists") or []
                                sp_aid = artists[0]["id"] if artists else None
                                now_iso = datetime.now(timezone.utc).isoformat()

                                pending_tracks.append((
                                    row_meta["track_id"],
                                    row_meta["track_key"],
                                    row_meta["artist_key"],
                                    sp_aid,
                                    t.get("duration_ms"),
                                    rel_date,
                                    rel_year,
                                    img_url,
                                    t.get("popularity"),
                                    "spotify",
                                    now_iso,
                                ))
                                if sp_aid and row_meta["artist_key"]:
                                    pending_artist_links.append((sp_aid, row_meta["artist_key"]))
                                enriched_tracks += 1
                            elif resp.status_code == 404:
                                # Track removed from Spotify catalog; skip quietly
                                pass
                            else:
                                consecutive_errors += 1
                                if consecutive_errors >= 5:
                                    errors.append(f"Spotify tracks HTTP {resp.status_code}: {resp.text[:120]}")
                                    break

                            if len(pending_tracks) >= 15 or idx == len(track_rows):
                                with db_session() as conn:
                                    if pending_tracks:
                                        conn.executemany(
                                            """
                                            INSERT OR REPLACE INTO track_metadata (
                                                track_id, track_key, artist_key, spotify_artist_id,
                                                duration_ms, release_date, release_year, album_image_url,
                                                popularity, source, enriched_at
                                            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                                            """,
                                            pending_tracks,
                                        )
                                        pending_tracks.clear()
                                    if pending_artist_links:
                                        conn.executemany(
                                            """
                                            UPDATE artist_metadata
                                            SET spotify_artist_id = COALESCE(spotify_artist_id, ?)
                                            WHERE artist_key = ?
                                            """,
                                            pending_artist_links,
                                        )
                                        pending_artist_links.clear()

                            self._update(
                                processed=idx,
                                enriched_tracks=enriched_tracks,
                                message=f"Spotify tracks: {idx}/{len(track_rows)} — {row_meta['track_name'] or row_meta['track_id']}",
                            )
                            time.sleep(0.08)

                        # Fetch Spotify artist portraits (and genres if available on Extended Quota apps)
                        with db_session() as conn:
                            sp_artists = conn.execute(
                                """
                                SELECT am.artist_key, am.artist_name, am.spotify_artist_id, COUNT(s.id) AS plays
                                FROM artist_metadata am
                                JOIN streams s ON s.artist_key = am.artist_key
                                WHERE s.dataset_id = ?
                                  AND s.media_type = 'music'
                                  AND (am.image_url IS NULL OR am.image_url = '')
                                GROUP BY am.artist_key
                                ORDER BY plays DESC
                                LIMIT ?
                                """,
                                (dataset_id, max_artists),
                            ).fetchall()

                        self._update(
                            stage="spotify_artists",
                            processed=0,
                            total=len(sp_artists),
                            message=f"Fetching Spotify artist artwork ({len(sp_artists)} artists)...",
                        )

                        consecutive_errors = 0
                        for idx, row_meta in enumerate(sp_artists, 1):
                            if self._stop_event.is_set():
                                break
                            sp_aid = row_meta["spotify_artist_id"]
                            art = None

                            if sp_aid:
                                resp = self._spotify_get_with_retry(
                                    client,
                                    f"https://api.spotify.com/v1/artists/{sp_aid}",
                                    headers=headers,
                                )
                                if resp.status_code == 200:
                                    art = resp.json()
                                    consecutive_errors = 0
                                elif resp.status_code >= 400 and resp.status_code != 404:
                                    consecutive_errors += 1
                            else:
                                # Look up artist by name via /v1/search (returns images + Spotify ID)
                                resp = self._spotify_get_with_retry(
                                    client,
                                    "https://api.spotify.com/v1/search",
                                    headers=headers,
                                    params={"q": row_meta["artist_name"], "type": "artist", "limit": 3},
                                )
                                if resp.status_code == 200:
                                    consecutive_errors = 0
                                    items = ((resp.json().get("artists") or {}).get("items")) or []
                                    target_low = row_meta["artist_name"].strip().lower()
                                    for cand in items:
                                        if (cand.get("name") or "").strip().lower() == target_low:
                                            art = cand
                                            break
                                    if not art and items:
                                        art = items[0]
                                elif resp.status_code >= 400:
                                    consecutive_errors += 1

                            if consecutive_errors >= 5:
                                errors.append(f"Spotify artists stopped after HTTP {resp.status_code}")
                                break

                            if art:
                                imgs = art.get("images") or []
                                img_url = imgs[1]["url"] if len(imgs) > 1 else (imgs[0]["url"] if imgs else None)
                                sp_genres = list(art.get("genres") or [])
                                now_iso = datetime.now(timezone.utc).isoformat()
                                with db_session() as conn:
                                    existing_row = conn.execute(
                                        "SELECT raw_genres_json, primary_broad_genre FROM artist_metadata WHERE artist_key = ?",
                                        (row_meta["artist_key"],),
                                    ).fetchone()
                                    existing_tags = json.loads(existing_row["raw_genres_json"] or "[]") if existing_row else []
                                    if sp_genres:
                                        merged = sp_genres + existing_tags
                                        cleaned, broads, primary = classify_artist_genres(row_meta["artist_key"], merged, overrides)
                                        conn.execute(
                                            """
                                            UPDATE artist_metadata
                                            SET spotify_artist_id = COALESCE(?, spotify_artist_id),
                                                raw_genres_json = ?,
                                                broad_genres_json = ?,
                                                primary_broad_genre = ?,
                                                image_url = COALESCE(?, image_url),
                                                popularity = COALESCE(?, popularity),
                                                source = CASE WHEN source IS NULL THEN 'spotify' WHEN source LIKE '%spotify%' THEN source ELSE 'spotify+' || source END,
                                                enriched_at = ?
                                            WHERE artist_key = ?
                                            """,
                                            (
                                                art.get("id"),
                                                json.dumps(cleaned),
                                                json.dumps(broads),
                                                primary,
                                                img_url,
                                                art.get("popularity"),
                                                now_iso,
                                                row_meta["artist_key"],
                                            ),
                                        )
                                        if primary and not (existing_row and existing_row["primary_broad_genre"]):
                                            enriched_artists += 1
                                    else:
                                        # Spotify Dev Mode omits genres; store portrait & ID so genre fallbacks still run
                                        conn.execute(
                                            """
                                            UPDATE artist_metadata
                                            SET spotify_artist_id = COALESCE(?, spotify_artist_id),
                                                image_url = COALESCE(?, image_url)
                                            WHERE artist_key = ?
                                            """,
                                            (art.get("id"), img_url, row_meta["artist_key"]),
                                        )

                            self._update(
                                processed=idx,
                                enriched_artists=enriched_artists,
                                message=f"Spotify artists: {idx}/{len(sp_artists)} — {row_meta['artist_name']}",
                            )
                            time.sleep(0.08)
                    except Exception as exc:
                        errors.append(f"Spotify: {exc}")

                # ── STAGE 2: Last.fm API for rich community genre tags ──
                if not self._stop_event.is_set() and "lastfm" in providers and settings.get("lastfm_api_key"):
                    lfm_key = settings["lastfm_api_key"]
                    with db_session() as conn:
                        targets = conn.execute(
                            """
                            SELECT am.artist_key, am.artist_name, COUNT(s.id) AS plays
                            FROM artist_metadata am
                            JOIN streams s ON s.artist_key = am.artist_key
                            WHERE s.dataset_id = ?
                              AND s.media_type = 'music'
                              AND (am.primary_broad_genre IS NULL OR am.primary_broad_genre = '')
                            GROUP BY am.artist_key
                            ORDER BY plays DESC
                            LIMIT ?
                            """,
                            (dataset_id, max_artists),
                        ).fetchall()

                    self._update(
                        stage="lastfm",
                        processed=0,
                        total=len(targets),
                        message=f"Enriching top {len(targets)} untagged artists via Last.fm...",
                    )
                    for idx, r in enumerate(targets, 1):
                        if self._stop_event.is_set():
                            break
                        try:
                            resp = client.get(
                                "https://ws.audioscrobbler.com/2.0/",
                                params={
                                    "method": "artist.getTopTags",
                                    "artist": r["artist_name"],
                                    "api_key": lfm_key,
                                    "format": "json",
                                    "autocorrect": 1,
                                },
                            )
                            if resp.status_code == 200:
                                payload = resp.json()
                                tags_raw = ((payload.get("toptags") or {}).get("tag")) or []
                                if isinstance(tags_raw, dict):
                                    tags_raw = [tags_raw]
                                tag_names = [t.get("name", "") for t in tags_raw[:12] if int(t.get("count", 1) or 0) >= 5]
                                if not tag_names:
                                    tag_names = [t.get("name", "") for t in tags_raw[:8]]
                                cleaned, broads, primary = classify_artist_genres(r["artist_key"], tag_names, overrides)
                                now_iso = datetime.now(timezone.utc).isoformat()
                                with db_session() as conn:
                                    conn.execute(
                                        """
                                        UPDATE artist_metadata
                                        SET raw_genres_json = ?,
                                            broad_genres_json = ?,
                                            primary_broad_genre = ?,
                                            source = CASE WHEN source IS NULL THEN 'lastfm' ELSE source || '+lastfm' END,
                                            enriched_at = ?
                                        WHERE artist_key = ?
                                        """,
                                        (json.dumps(cleaned), json.dumps(broads), primary, now_iso, r["artist_key"]),
                                    )
                                if primary:
                                    enriched_artists += 1
                        except Exception:
                            pass

                        self._update(
                            processed=idx,
                            enriched_artists=enriched_artists,
                            message=f"Last.fm: {idx}/{len(targets)} — {r['artist_name']}",
                        )
                        time.sleep(0.24)

                # ── STAGE 3: MusicBrainz fallback (Zero API Key, rich subgenres) ──
                if not self._stop_event.is_set() and "musicbrainz" in providers:
                    with db_session() as conn:
                        targets = conn.execute(
                            """
                            SELECT am.artist_key, am.artist_name, COUNT(s.id) AS plays
                            FROM artist_metadata am
                            JOIN streams s ON s.artist_key = am.artist_key
                            WHERE s.dataset_id = ?
                              AND s.media_type = 'music'
                              AND (am.primary_broad_genre IS NULL OR am.primary_broad_genre = '')
                              AND (am.source IS NULL OR am.source NOT LIKE '%musicbrainz%')
                            GROUP BY am.artist_key
                            ORDER BY plays DESC
                            LIMIT ?
                            """,
                            (dataset_id, max_artists),
                        ).fetchall()

                    self._update(
                        stage="musicbrainz",
                        processed=0,
                        total=len(targets),
                        message=f"Enriching top {len(targets)} untagged artists via MusicBrainz (free, 1 req/sec)...",
                    )
                    for idx, r in enumerate(targets, 1):
                        if self._stop_event.is_set():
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
                                tag_names: List[str] = []
                                if chosen:
                                    tags = chosen.get("tags") or []
                                    tags_sorted = sorted(tags, key=lambda t: -int(t.get("count", 0) or 0))
                                    tag_names = [t.get("name", "") for t in tags_sorted[:10]]
                                cleaned, broads, primary = classify_artist_genres(r["artist_key"], tag_names, overrides)
                                now_iso = datetime.now(timezone.utc).isoformat()
                                with db_session() as conn:
                                    conn.execute(
                                        """
                                        UPDATE artist_metadata
                                        SET raw_genres_json = ?,
                                            broad_genres_json = ?,
                                            primary_broad_genre = ?,
                                            source = CASE WHEN source IS NULL THEN 'musicbrainz' ELSE source || '+musicbrainz' END,
                                            enriched_at = ?
                                        WHERE artist_key = ?
                                        """,
                                        (json.dumps(cleaned), json.dumps(broads), primary, now_iso, r["artist_key"]),
                                    )
                                if primary:
                                    enriched_artists += 1
                            elif resp.status_code == 503:
                                time.sleep(2.5)
                        except Exception:
                            pass

                        self._update(
                            processed=idx,
                            enriched_artists=enriched_artists,
                            message=f"MusicBrainz: {idx}/{len(targets)} — {r['artist_name']}",
                        )
                        time.sleep(1.08)

                # ── STAGE 4: iTunes Catalog fallback (Zero API Key, fast high-coverage genre fill) ──
                if not self._stop_event.is_set() and "itunes" in providers:
                    with db_session() as conn:
                        targets = conn.execute(
                            """
                            SELECT am.artist_key, am.artist_name, COUNT(s.id) AS plays
                            FROM artist_metadata am
                            JOIN streams s ON s.artist_key = am.artist_key
                            WHERE s.dataset_id = ?
                              AND s.media_type = 'music'
                              AND (am.primary_broad_genre IS NULL OR am.primary_broad_genre = '')
                              AND (am.source IS NULL OR am.source NOT LIKE '%itunes%')
                            GROUP BY am.artist_key
                            ORDER BY plays DESC
                            LIMIT ?
                            """,
                            (dataset_id, max_artists),
                        ).fetchall()

                    self._update(
                        stage="itunes",
                        processed=0,
                        total=len(targets),
                        message=f"Filling remaining genres via iTunes Catalog ({len(targets)} artists)...",
                    )
                    for idx, r in enumerate(targets, 1):
                        if self._stop_event.is_set():
                            break
                        try:
                            resp = client.get(
                                "https://itunes.apple.com/search",
                                params={
                                    "term": r["artist_name"],
                                    "entity": "musicArtist",
                                    "limit": 3,
                                },
                            )
                            if resp.status_code == 200:
                                results = resp.json().get("results") or []
                                chosen = None
                                target_low = r["artist_name"].strip().lower()
                                for cand in results:
                                    if (cand.get("artistName") or "").strip().lower() == target_low:
                                        chosen = cand
                                        break
                                if not chosen and results:
                                    chosen = results[0]
                                raw_g = chosen.get("primaryGenreName") if chosen else None
                                tag_names = [raw_g] if raw_g else []
                                cleaned, broads, primary = classify_artist_genres(r["artist_key"], tag_names, overrides)
                                now_iso = datetime.now(timezone.utc).isoformat()
                                with db_session() as conn:
                                    conn.execute(
                                        """
                                        UPDATE artist_metadata
                                        SET raw_genres_json = ?,
                                            broad_genres_json = ?,
                                            primary_broad_genre = ?,
                                            source = CASE WHEN source IS NULL THEN 'itunes' ELSE source || '+itunes' END,
                                            enriched_at = ?
                                        WHERE artist_key = ?
                                        """,
                                        (json.dumps(cleaned), json.dumps(broads), primary, now_iso, r["artist_key"]),
                                    )
                                if primary:
                                    enriched_artists += 1
                            elif resp.status_code in (403, 429):
                                time.sleep(2.0)
                        except Exception:
                            pass

                        self._update(
                            processed=idx,
                            enriched_artists=enriched_artists,
                            message=f"iTunes Catalog: {idx}/{len(targets)} — {r['artist_name']}",
                        )
                        time.sleep(0.22)

                # ── STAGE 5: Deezer Public API (Zero API Key, global fan counts -> 0..100 popularity) ──
                if not self._stop_event.is_set() and "deezer" in providers:
                    with db_session() as conn:
                        targets = conn.execute(
                            """
                            SELECT am.artist_key, am.artist_name, COUNT(s.id) AS plays
                            FROM artist_metadata am
                            JOIN streams s ON s.artist_key = am.artist_key
                            WHERE s.dataset_id = ?
                              AND s.media_type = 'music'
                              AND am.popularity IS NULL
                              AND (am.source IS NULL OR am.source NOT LIKE '%deezer%')
                            GROUP BY am.artist_key
                            ORDER BY plays DESC
                            LIMIT ?
                            """,
                            (dataset_id, max_artists),
                        ).fetchall()

                    self._update(
                        stage="deezer",
                        processed=0,
                        total=len(targets),
                        message=f"Scoring global artist popularity via Deezer ({len(targets)} artists)...",
                    )
                    for idx, r in enumerate(targets, 1):
                        if self._stop_event.is_set():
                            break
                        try:
                            found = lookup_deezer_artist_popularity(client, r["artist_name"])
                            now_iso = datetime.now(timezone.utc).isoformat()
                            if found:
                                pop, pic, _nb_fan = found
                                with db_session() as conn:
                                    conn.execute(
                                        """
                                        UPDATE artist_metadata
                                        SET popularity = ?,
                                            image_url = COALESCE(NULLIF(image_url, ''), ?),
                                            source = CASE WHEN source IS NULL OR source = '' THEN 'deezer' ELSE source || '+deezer' END,
                                            enriched_at = COALESCE(enriched_at, ?)
                                        WHERE artist_key = ?
                                        """,
                                        (pop, pic, now_iso, r["artist_key"]),
                                    )
                                enriched_artists += 1
                            else:
                                with db_session() as conn:
                                    conn.execute(
                                        """
                                        UPDATE artist_metadata
                                        SET source = CASE WHEN source IS NULL OR source = '' THEN 'deezer' ELSE source || '+deezer' END
                                        WHERE artist_key = ?
                                        """,
                                        (r["artist_key"],),
                                    )
                        except Exception:
                            pass

                        self._update(
                            processed=idx,
                            enriched_artists=enriched_artists,
                            message=f"Deezer Popularity: {idx}/{len(targets)} — {r['artist_name']}",
                        )
                        time.sleep(0.11)

            if enriched_artists > 0 or enriched_tracks > 0:
                analytics_cache.bump_data_version(clear_disk=True)

            final_status = "stopped" if self._stop_event.is_set() else "completed"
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
