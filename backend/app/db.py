import gzip
import hashlib
import os
import re
import shutil
import sqlite3
import unicodedata
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Dict, Iterable, Iterator, List, Optional, Tuple

from . import config
from .config import (
    DB_PATH,
    LEGACY_DB_PATH,
    OPEN_CATALOG_DB_PATH,
    OPEN_CATALOG_SEED_PATH,
    PERSONAL_DB_PATH,
    RUNTIME_CACHE_DB_PATH,
)
from .listener_context import get_current_listener_id

# ── 1. Personal Store Schema (main -> data/personal.db) ──────────────────────

PERSONAL_SCHEMA_SQL = """
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS datasets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    source_type TEXT NOT NULL DEFAULT 'folder',
    created_at TEXT NOT NULL,
    total_rows INTEGER NOT NULL DEFAULT 0,
    music_rows INTEGER NOT NULL DEFAULT 0,
    min_ts TEXT,
    max_ts TEXT
);

CREATE TABLE IF NOT EXISTS streams (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    dataset_id INTEGER NOT NULL,
    ts TEXT NOT NULL,
    ts_epoch INTEGER NOT NULL,
    year INTEGER NOT NULL,
    year_month TEXT NOT NULL,
    hour INTEGER NOT NULL,
    day_of_week INTEGER NOT NULL,
    ms_played INTEGER NOT NULL DEFAULT 0,
    media_type TEXT NOT NULL DEFAULT 'music',
    track_name TEXT,
    artist_name TEXT,
    album_name TEXT,
    track_uri TEXT,
    track_id TEXT,
    artist_key TEXT,
    track_key TEXT,
    album_key TEXT,
    episode_name TEXT,
    episode_show_name TEXT,
    audiobook_title TEXT,
    reason_start TEXT,
    reason_end TEXT,
    shuffle INTEGER NOT NULL DEFAULT 0,
    skipped INTEGER NOT NULL DEFAULT 0,
    offline INTEGER NOT NULL DEFAULT 0,
    incognito_mode INTEGER NOT NULL DEFAULT 0,
    conn_country TEXT,
    platform TEXT,
    FOREIGN KEY (dataset_id) REFERENCES datasets(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_streams_dataset_ts ON streams(dataset_id, ts_epoch);
CREATE INDEX IF NOT EXISTS idx_streams_dataset_media_ts ON streams(dataset_id, media_type, ts_epoch);
CREATE INDEX IF NOT EXISTS idx_streams_dataset_filter ON streams(dataset_id, media_type, skipped, ms_played, year_month);
CREATE INDEX IF NOT EXISTS idx_streams_dataset_artist ON streams(dataset_id, artist_key);
CREATE INDEX IF NOT EXISTS idx_streams_dataset_track ON streams(dataset_id, track_key);
CREATE INDEX IF NOT EXISTS idx_streams_dataset_album ON streams(dataset_id, album_key);

-- Local key/value settings (API keys, preferences, cache version)
CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

-- Persisted enrichment job state
CREATE TABLE IF NOT EXISTS enrichment_jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    dataset_id INTEGER,
    status TEXT NOT NULL,
    stage TEXT NOT NULL DEFAULT '',
    processed INTEGER NOT NULL DEFAULT 0,
    total INTEGER NOT NULL DEFAULT 0,
    enriched_artists INTEGER NOT NULL DEFAULT 0,
    enriched_tracks INTEGER NOT NULL DEFAULT 0,
    message TEXT NOT NULL DEFAULT '',
    started_at TEXT NOT NULL,
    finished_at TEXT
);

-- Connected Spotify OAuth accounts (PKCE tokens stored locally)
CREATE TABLE IF NOT EXISTS spotify_accounts (
    spotify_user_id TEXT PRIMARY KEY,
    display_name TEXT,
    avatar_url TEXT,
    country TEXT,
    product TEXT,
    profile_url TEXT,
    access_token TEXT NOT NULL,
    refresh_token TEXT,
    token_type TEXT NOT NULL DEFAULT 'Bearer',
    scope TEXT NOT NULL DEFAULT '',
    expires_at INTEGER NOT NULL,
    connected_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1
);

-- Ephemeral PKCE state store for in-flight OAuth redirects
CREATE TABLE IF NOT EXISTS spotify_oauth_states (
    state TEXT PRIMARY KEY,
    code_verifier TEXT NOT NULL,
    redirect_uri TEXT NOT NULL,
    frontend_origin TEXT NOT NULL,
    created_at INTEGER NOT NULL
);

-- Cached live Spotify Web API snapshots (top artists/tracks/recent plays)
CREATE TABLE IF NOT EXISTS spotify_live_cache (
    cache_key TEXT PRIMARY KEY,
    spotify_user_id TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    fetched_at INTEGER NOT NULL
);

-- Locally accumulated timestamped plays from /v1/me/player/recently-played
CREATE TABLE IF NOT EXISTS spotify_recent_plays (
    spotify_user_id TEXT NOT NULL,
    played_at TEXT NOT NULL,
    played_at_epoch INTEGER NOT NULL,
    track_id TEXT NOT NULL,
    track_name TEXT NOT NULL,
    artist_name TEXT NOT NULL,
    album_name TEXT,
    album_image_url TEXT,
    duration_ms INTEGER,
    popularity INTEGER,
    track_url TEXT,
    artist_key TEXT,
    PRIMARY KEY (spotify_user_id, played_at, track_id)
);

CREATE INDEX IF NOT EXISTS idx_spotify_recent_user_epoch
    ON spotify_recent_plays(spotify_user_id, played_at_epoch DESC);

-- Persisted user feedback on recommendations (saved for later & dismissed)
CREATE TABLE IF NOT EXISTS recommendation_feedback (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    item_key TEXT NOT NULL UNIQUE,
    entity_type TEXT NOT NULL,
    action TEXT NOT NULL,
    title TEXT NOT NULL,
    subtitle TEXT,
    album_name TEXT,
    image_url TEXT,
    preview_url TEXT,
    spotify_url TEXT,
    genre TEXT,
    reason TEXT,
    shelf TEXT,
    novelty TEXT,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rec_feedback_action
    ON recommendation_feedback(action, created_at DESC);

-- Personal genre overrides derived from data/genre_overrides.json (layers over immutable Open Catalog)
CREATE TABLE IF NOT EXISTS artist_genre_overrides (
    artist_key TEXT PRIMARY KEY,
    raw_genres_json TEXT NOT NULL DEFAULT '[]',
    broad_genres_json TEXT NOT NULL DEFAULT '[]',
    primary_broad_genre TEXT,
    updated_at TEXT NOT NULL
);
"""

# ── 2. Runtime Cache Schema (rtcache -> data/runtime_cache.db) ───────────────

RUNTIME_CACHE_SCHEMA_SQL = """
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;

-- On-the-fly open-licensed (MusicBrainz + ListenBrainz) artist metadata misses
CREATE TABLE IF NOT EXISTS rt_artist_metadata (
    artist_key TEXT PRIMARY KEY,
    artist_name TEXT NOT NULL,
    mbid TEXT,
    raw_genres_json TEXT NOT NULL DEFAULT '[]',
    broad_genres_json TEXT NOT NULL DEFAULT '[]',
    primary_broad_genre TEXT,
    popularity INTEGER,
    lb_listeners INTEGER,
    artist_type TEXT,
    origin TEXT,
    active_years TEXT,
    disambiguation TEXT,
    source TEXT,
    enriched_at TEXT
);

-- On-the-fly open-licensed (MusicBrainz + ListenBrainz) track metadata
CREATE TABLE IF NOT EXISTS track_metadata (
    track_id TEXT PRIMARY KEY,
    track_key TEXT,
    artist_key TEXT,
    recording_mbid TEXT,
    duration_ms INTEGER,
    release_date TEXT,
    release_year INTEGER,
    popularity INTEGER,
    lb_listens INTEGER,
    source TEXT,
    enriched_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_track_meta_artist ON track_metadata(artist_key);
CREATE INDEX IF NOT EXISTS idx_track_meta_key ON track_metadata(track_key);

-- Persistent versioned analytics response cache
CREATE TABLE IF NOT EXISTS analytics_cache (
    cache_key TEXT PRIMARY KEY,
    endpoint TEXT NOT NULL,
    dataset_id INTEGER,
    data_version INTEGER NOT NULL,
    payload_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_analytics_cache_ver_time ON analytics_cache(data_version, updated_at);

-- Cached external encyclopedic info for artists, tracks, albums & genres (30-day TTL)
CREATE TABLE IF NOT EXISTS entity_external_info (
    cache_key TEXT PRIMARY KEY,
    entity_type TEXT NOT NULL,
    entity_key TEXT NOT NULL,
    title TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    fetched_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_entity_ext_info_type_key
    ON entity_external_info(entity_type, entity_key);

-- Open-licensed (Wikimedia / Cover Art Archive) artwork URL cache (30-day TTL; never stores proprietary Deezer/Spotify URLs per ADR-0003)
CREATE TABLE IF NOT EXISTS open_artwork_cache (
    cache_key TEXT PRIMARY KEY,
    url TEXT NOT NULL,
    source TEXT NOT NULL,
    fetched_at INTEGER NOT NULL
);
"""

# ── 3. Open Catalog Schema (catalog -> read-only data/open_catalog.db) ───────

OPEN_CATALOG_SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS catalog_artists (
    artist_key TEXT PRIMARY KEY,
    mbid TEXT NOT NULL,
    artist_name TEXT NOT NULL,
    raw_genres_json TEXT NOT NULL DEFAULT '[]',
    broad_genres_json TEXT NOT NULL DEFAULT '[]',
    primary_broad_genre TEXT,
    popularity INTEGER,
    lb_listeners INTEGER,
    artist_type TEXT,
    origin TEXT,
    active_years TEXT,
    disambiguation TEXT
);

CREATE TABLE IF NOT EXISTS catalog_artist_aliases (
    alias_key TEXT PRIMARY KEY,
    artist_key TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_catalog_aliases_target ON catalog_artist_aliases(artist_key);

CREATE TABLE IF NOT EXISTS catalog_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
"""

PERSONAL_MIGRATION_TABLES: Tuple[str, ...] = (
    "datasets",
    "streams",
    "app_settings",
    "enrichment_jobs",
    "spotify_accounts",
    "spotify_oauth_states",
    "spotify_live_cache",
    "spotify_recent_plays",
    "recommendation_feedback",
)


def fold_artist_key(text: Optional[str]) -> Optional[str]:
    """Return lowercase, whitespace-collapsed, accent-folded key for alias matching."""
    if not text:
        return None
    norm = unicodedata.normalize("NFKD", text.strip().lower())
    stripped = "".join(ch for ch in norm if not unicodedata.combining(ch))
    cleaned = re.sub(r"\s+", " ", stripped).strip()
    return cleaned or None


def _resolve_paths() -> Tuple[Path, Path, Path, Path, Path]:
    """Resolve active (personal, rtcache, catalog, seed, legacy) DB paths.

    In Hosted Mode, routes Personal Store to `data/users/<listener>/personal.db`
    while sharing read-only Open Catalog and open-licensed Runtime Cache.
    Supports legacy tests that only monkeypatch `db.DB_PATH` by placing sibling
    runtime_cache and open_catalog files beside `DB_PATH`.
    """
    listener_id = get_current_listener_id()
    if listener_id:
        user_dir = Path(config.USERS_DIR) / listener_id
        return (
            user_dir / "personal.db",
            Path(RUNTIME_CACHE_DB_PATH),
            Path(OPEN_CATALOG_DB_PATH),
            Path(OPEN_CATALOG_SEED_PATH),
            user_dir / "_no_legacy.db",
        )
    if DB_PATH != PERSONAL_DB_PATH:
        base_dir = Path(DB_PATH).parent
        return (
            Path(DB_PATH),
            base_dir / "runtime_cache.db",
            base_dir / "open_catalog.db",
            base_dir / "_no_seed.db.gz",
            base_dir / "_no_legacy.db",
        )
    return (
        Path(PERSONAL_DB_PATH),
        Path(RUNTIME_CACHE_DB_PATH),
        Path(OPEN_CATALOG_DB_PATH),
        Path(OPEN_CATALOG_SEED_PATH),
        Path(LEGACY_DB_PATH),
    )


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        while True:
            chunk = f.read(1024 * 1024)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


def _ensure_empty_open_catalog(catalog_path: Path) -> None:
    catalog_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(catalog_path))
    try:
        conn.executescript(OPEN_CATALOG_SCHEMA_SQL)
        conn.commit()
    finally:
        conn.close()


def ensure_open_catalog() -> Path:
    """Ensure the read-only Open Catalog SQLite file is extracted and up-to-date."""
    _personal, _rtcache, catalog_path, seed_path, _legacy = _resolve_paths()
    catalog_path.parent.mkdir(parents=True, exist_ok=True)
    stamp_path = catalog_path.with_suffix(".db.sha256")

    if seed_path.exists():
        expected_hash = _sha256_file(seed_path)
        current_hash = stamp_path.read_text(encoding="utf-8").strip() if stamp_path.exists() else ""
        if not catalog_path.exists() or current_hash != expected_hash:
            tmp_path = catalog_path.with_suffix(".db.tmp")
            try:
                with gzip.open(seed_path, "rb") as src, tmp_path.open("wb") as dst:
                    shutil.copyfileobj(src, dst, length=1024 * 1024)
                # Validate extracted SQLite contains catalog_artists before swapping
                check = sqlite3.connect(str(tmp_path))
                try:
                    has_tbl = check.execute(
                        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='catalog_artists'"
                    ).fetchone()
                    if not has_tbl:
                        raise RuntimeError("Extracted Open Catalog is missing catalog_artists table.")
                finally:
                    check.close()
                os.replace(tmp_path, catalog_path)
                stamp_path.write_text(expected_hash, encoding="utf-8")
            finally:
                if tmp_path.exists():
                    tmp_path.unlink(missing_ok=True)
    elif not catalog_path.exists():
        _ensure_empty_open_catalog(catalog_path)

    return catalog_path


def _ensure_runtime_cache(rtcache_path: Path) -> None:
    rtcache_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(rtcache_path), timeout=30.0)
    try:
        conn.executescript(RUNTIME_CACHE_SCHEMA_SQL)
        conn.commit()
    finally:
        conn.close()


def _migrate_legacy_db_if_needed(personal_path: Path, legacy_path: Path) -> bool:
    """One-time startup migration from legacy spotify_stats.db into Personal Store.

    Copies personal tables only, leaves spotify_stats.db untouched as a backup,
    and intentionally leaves Runtime Cache clean of legacy Spotify/Deezer rows.
    """
    if personal_path.exists() or not legacy_path.exists():
        return False
    try:
        if personal_path.resolve() == legacy_path.resolve():
            return False
    except OSError:
        return False

    personal_path.parent.mkdir(parents=True, exist_ok=True)
    dst = sqlite3.connect(personal_path.resolve().as_uri(), uri=True, timeout=30.0)
    try:
        dst.executescript(PERSONAL_SCHEMA_SQL)
        dst.execute("PRAGMA foreign_keys = OFF;")
        legacy_uri = f"{legacy_path.resolve().as_uri()}?mode=ro"
        dst.execute("ATTACH DATABASE ? AS legacy_src", (legacy_uri,))

        legacy_tables = {
            r[0]
            for r in dst.execute(
                "SELECT name FROM legacy_src.sqlite_master WHERE type='table'"
            ).fetchall()
        }

        for tbl in PERSONAL_MIGRATION_TABLES:
            if tbl not in legacy_tables:
                continue
            dst_cols = [r[1] for r in dst.execute(f"PRAGMA main.table_info({tbl})").fetchall()]
            src_cols = {r[1] for r in dst.execute(f"PRAGMA legacy_src.table_info({tbl})").fetchall()}
            common = [c for c in dst_cols if c in src_cols]
            if not common:
                continue
            cols_sql = ", ".join(common)
            dst.execute(
                f"INSERT OR IGNORE INTO main.{tbl} ({cols_sql}) "
                f"SELECT {cols_sql} FROM legacy_src.{tbl}"
            )

        # Preserve autoincrement sequence positions if present
        if "sqlite_sequence" in legacy_tables:
            dst.execute("DELETE FROM main.sqlite_sequence")
            placeholders = ",".join("?" for _ in PERSONAL_MIGRATION_TABLES)
            dst.execute(
                f"INSERT INTO main.sqlite_sequence (name, seq) "
                f"SELECT name, seq FROM legacy_src.sqlite_sequence WHERE name IN ({placeholders})",
                PERSONAL_MIGRATION_TABLES,
            )

        # Bump analytics_data_version so fresh Runtime Cache starts cleanly
        ver_row = dst.execute(
            "SELECT value FROM main.app_settings WHERE key = 'analytics_data_version'"
        ).fetchone()
        next_ver = (int(ver_row[0]) + 1) if (ver_row and str(ver_row[0]).isdigit()) else 1
        dst.execute(
            "INSERT OR REPLACE INTO main.app_settings (key, value) VALUES ('analytics_data_version', ?)",
            (str(next_ver),),
        )

        dst.commit()
        dst.execute("DETACH DATABASE legacy_src")
        dst.execute("PRAGMA foreign_keys = ON;")
        return True
    except Exception:
        dst.rollback()
        dst.close()
        if personal_path.exists():
            personal_path.unlink(missing_ok=True)
        raise
    finally:
        try:
            dst.close()
        except Exception:
            pass


def _ensure_personal_schema(personal_path: Path) -> None:
    personal_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(personal_path), timeout=30.0)
    try:
        conn.executescript(PERSONAL_SCHEMA_SQL)
        conn.commit()
    finally:
        conn.close()


def _is_low_ram_mode() -> bool:
    return (os.environ.get("SOUNDWEAVE_LOW_RAM") or "").strip().lower() in ("1", "true", "yes", "on")


def get_connection() -> sqlite3.Connection:
    personal_path, rtcache_path, catalog_path, _seed, _legacy = _resolve_paths()
    personal_path.parent.mkdir(parents=True, exist_ok=True)
    if not personal_path.exists():
        _ensure_personal_schema(personal_path)
    if not rtcache_path.exists():
        _ensure_runtime_cache(rtcache_path)
    if not catalog_path.exists():
        ensure_open_catalog()

    conn = sqlite3.connect(
        personal_path.resolve().as_uri(),
        uri=True,
        timeout=30.0,
        check_same_thread=False,
    )
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    conn.execute("PRAGMA temp_store = MEMORY;")
    if _is_low_ram_mode():
        conn.execute("PRAGMA cache_size = -8000;")
        conn.execute("PRAGMA mmap_size = 16777216;")
    else:
        conn.execute("PRAGMA cache_size = -32000;")
        conn.execute("PRAGMA mmap_size = 134217728;")

    conn.execute("ATTACH DATABASE ? AS rtcache", (str(rtcache_path.resolve()),))
    catalog_uri = f"{catalog_path.resolve().as_uri()}?mode=ro"
    conn.execute("ATTACH DATABASE ? AS catalog", (catalog_uri,))
    conn.create_function("fold_key", 1, fold_artist_key, deterministic=True)
    return conn


@contextmanager
def db_session() -> Iterator[sqlite3.Connection]:
    conn = get_connection()
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db() -> None:
    personal_path, rtcache_path, _catalog_path, _seed, legacy_path = _resolve_paths()
    _migrate_legacy_db_if_needed(personal_path, legacy_path)
    ensure_open_catalog()
    _ensure_runtime_cache(rtcache_path)

    personal_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(personal_path), timeout=30.0)
    try:
        conn.executescript(PERSONAL_SCHEMA_SQL)
        conn.commit()
    finally:
        conn.close()


# ── Layered Artist Metadata Resolution Helpers ───────────────────────────────


def artist_meta_joins(key_expr: str, prefix: str = "am") -> str:
    """Return indexed LEFT JOIN clauses merging Personal Overrides > Runtime Cache > Open Catalog."""
    p = prefix
    return (
        f"LEFT JOIN main.artist_genre_overrides {p}_ov ON {p}_ov.artist_key = {key_expr}\n"
        f"LEFT JOIN rtcache.rt_artist_metadata {p}_rt ON {p}_rt.artist_key = {key_expr}\n"
        f"LEFT JOIN catalog.catalog_artist_aliases {p}_al ON {p}_al.alias_key = {key_expr}\n"
        f"LEFT JOIN catalog.catalog_artist_aliases {p}_alf ON {p}_al.artist_key IS NULL AND {p}_alf.alias_key = fold_key({key_expr})\n"
        f"LEFT JOIN catalog.catalog_artists {p}_ca ON {p}_ca.artist_key = COALESCE({p}_al.artist_key, {p}_alf.artist_key, {key_expr})\n"
        f"LEFT JOIN catalog.catalog_artists {p}_caf ON {p}_ca.artist_key IS NULL AND {p}_caf.artist_key = fold_key({key_expr})"
    )


def am_expr(field: str, prefix: str = "am") -> str:
    """Return SQL COALESCE expression for a resolved artist metadata column."""
    p = prefix
    if field == "primary_broad_genre":
        return (
            f"COALESCE("
            f"NULLIF({p}_ov.primary_broad_genre, ''), "
            f"NULLIF({p}_rt.primary_broad_genre, ''), "
            f"NULLIF({p}_ca.primary_broad_genre, ''), "
            f"NULLIF({p}_caf.primary_broad_genre, ''))"
        )
    if field == "broad_genres_json":
        return (
            f"COALESCE("
            f"NULLIF(NULLIF({p}_ov.broad_genres_json, ''), '[]'), "
            f"NULLIF(NULLIF({p}_rt.broad_genres_json, ''), '[]'), "
            f"NULLIF(NULLIF({p}_ca.broad_genres_json, ''), '[]'), "
            f"NULLIF(NULLIF({p}_caf.broad_genres_json, ''), '[]'), '[]')"
        )
    if field == "raw_genres_json":
        return (
            f"COALESCE("
            f"NULLIF(NULLIF({p}_ov.raw_genres_json, ''), '[]'), "
            f"NULLIF(NULLIF({p}_rt.raw_genres_json, ''), '[]'), "
            f"NULLIF(NULLIF({p}_ca.raw_genres_json, ''), '[]'), "
            f"NULLIF(NULLIF({p}_caf.raw_genres_json, ''), '[]'), '[]')"
        )
    if field == "popularity":
        return f"COALESCE({p}_rt.popularity, {p}_ca.popularity, {p}_caf.popularity)"
    if field == "lb_listeners":
        return f"COALESCE({p}_rt.lb_listeners, {p}_ca.lb_listeners, {p}_caf.lb_listeners)"
    if field == "mbid":
        return f"COALESCE({p}_rt.mbid, {p}_ca.mbid, {p}_caf.mbid)"
    if field == "artist_name":
        return f"COALESCE({p}_rt.artist_name, {p}_ca.artist_name, {p}_caf.artist_name)"
    if field == "artist_type":
        return f"COALESCE({p}_rt.artist_type, {p}_ca.artist_type, {p}_caf.artist_type)"
    if field == "origin":
        return f"COALESCE({p}_rt.origin, {p}_ca.origin, {p}_caf.origin)"
    if field == "active_years":
        return f"COALESCE({p}_rt.active_years, {p}_ca.active_years, {p}_caf.active_years)"
    if field == "disambiguation":
        return f"COALESCE({p}_rt.disambiguation, {p}_ca.disambiguation, {p}_caf.disambiguation)"
    if field == "source":
        return (
            f"CASE "
            f"WHEN {p}_ov.artist_key IS NOT NULL THEN 'override' "
            f"WHEN {p}_rt.artist_key IS NOT NULL THEN {p}_rt.source "
            f"WHEN {p}_ca.artist_key IS NOT NULL OR {p}_caf.artist_key IS NOT NULL THEN 'open_catalog' "
            f"ELSE NULL END"
        )
    raise ValueError(f"Unsupported artist metadata field: {field}")


def resolve_artists(
    conn: sqlite3.Connection,
    artist_keys: Iterable[str],
) -> Dict[str, Dict[str, Any]]:
    """Resolve artist metadata across Personal Overrides > Runtime Cache > Open Catalog (with aliases)."""
    unique_keys = list(dict.fromkeys(k for k in artist_keys if k))
    if not unique_keys:
        return {}

    import json as _json

    out: Dict[str, Dict[str, Any]] = {}
    # Chunk to stay well within SQLite variable limits
    chunk_size = 400
    for i in range(0, len(unique_keys), chunk_size):
        chunk = unique_keys[i : i + chunk_size]
        ph = ",".join("?" for _ in chunk)

        # 1. Personal genre overrides
        ov_rows = {
            r["artist_key"]: dict(r)
            for r in conn.execute(
                f"SELECT artist_key, raw_genres_json, broad_genres_json, primary_broad_genre "
                f"FROM main.artist_genre_overrides WHERE artist_key IN ({ph})",
                chunk,
            ).fetchall()
        }

        # 2. Runtime Cache rows
        rt_rows = {
            r["artist_key"]: dict(r)
            for r in conn.execute(
                f"""
                SELECT artist_key, artist_name, mbid, raw_genres_json, broad_genres_json,
                       primary_broad_genre, popularity, lb_listeners, artist_type, origin,
                       active_years, disambiguation, source
                FROM rtcache.rt_artist_metadata
                WHERE artist_key IN ({ph})
                """,
                chunk,
            ).fetchall()
        }

        # 3. Open Catalog alias + direct matches (also check accent-folded variants)
        folded_map = {k: fold_artist_key(k) for k in chunk}
        lookup_keys = list(dict.fromkeys([*chunk, *(v for v in folded_map.values() if v)]))
        lph = ",".join("?" for _ in lookup_keys)
        alias_map = {
            r["alias_key"]: r["artist_key"]
            for r in conn.execute(
                f"SELECT alias_key, artist_key FROM catalog.catalog_artist_aliases WHERE alias_key IN ({lph})",
                lookup_keys,
            ).fetchall()
        }

        canonical_targets = list(
            dict.fromkeys(
                [
                    *lookup_keys,
                    *alias_map.values(),
                ]
            )
        )
        cph = ",".join("?" for _ in canonical_targets)
        cat_rows = {
            r["artist_key"]: dict(r)
            for r in conn.execute(
                f"""
                SELECT artist_key, mbid, artist_name, raw_genres_json, broad_genres_json,
                       primary_broad_genre, popularity, lb_listeners, artist_type, origin,
                       active_years, disambiguation
                FROM catalog.catalog_artists
                WHERE artist_key IN ({cph})
                """,
                canonical_targets,
            ).fetchall()
        }

        def _non_empty_json(row: Optional[Dict[str, Any]], col: str) -> Optional[str]:
            if not row:
                return None
            val = row.get(col)
            return val if val and val != "[]" else None

        for k in chunk:
            ov = ov_rows.get(k)
            rt = rt_rows.get(k)
            fk = folded_map.get(k)
            cat_key = alias_map.get(k) or (alias_map.get(fk) if fk else None) or (k if k in cat_rows else fk)
            ca = cat_rows.get(cat_key) if cat_key else None

            if not (ov or rt or ca):
                continue

            raw_json = _non_empty_json(ov, "raw_genres_json") or _non_empty_json(rt, "raw_genres_json") or _non_empty_json(ca, "raw_genres_json") or "[]"
            broad_json = _non_empty_json(ov, "broad_genres_json") or _non_empty_json(rt, "broad_genres_json") or _non_empty_json(ca, "broad_genres_json") or "[]"
            primary = (
                ((ov["primary_broad_genre"] or None) if ov else None)
                or ((rt["primary_broad_genre"] or None) if rt else None)
                or ((ca["primary_broad_genre"] or None) if ca else None)
            )

            source = (
                "override"
                if ov
                else (rt["source"] if rt else ("open_catalog" if ca else None))
            )

            out[k] = {
                "artist_key": k,
                "canonical_artist_key": (ca["artist_key"] if ca else k),
                "artist_name": (rt["artist_name"] if rt else None) or (ca["artist_name"] if ca else k),
                "mbid": (rt["mbid"] if rt else None) or (ca["mbid"] if ca else None),
                "raw_genres": _json.loads(raw_json or "[]"),
                "broad_genres": _json.loads(broad_json or "[]"),
                "raw_genres_json": raw_json or "[]",
                "broad_genres_json": broad_json or "[]",
                "primary_broad_genre": primary,
                "popularity": (rt["popularity"] if rt and rt["popularity"] is not None else (ca["popularity"] if ca else None)),
                "lb_listeners": (rt["lb_listeners"] if rt and rt["lb_listeners"] is not None else (ca["lb_listeners"] if ca else None)),
                "artist_type": (rt["artist_type"] if rt else None) or (ca["artist_type"] if ca else None),
                "origin": (rt["origin"] if rt else None) or (ca["origin"] if ca else None),
                "active_years": (rt["active_years"] if rt else None) or (ca["active_years"] if ca else None),
                "disambiguation": (rt["disambiguation"] if rt else None) or (ca["disambiguation"] if ca else None),
                "source": source,
                "in_open_catalog": ca is not None,
                "in_runtime_cache": rt is not None,
            }

    return out
