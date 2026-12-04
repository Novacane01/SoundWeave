import sqlite3
from contextlib import contextmanager
from typing import Iterator

from .config import DB_PATH


SCHEMA_SQL = """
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

-- Shared metadata cache across all datasets
CREATE TABLE IF NOT EXISTS artist_metadata (
    artist_key TEXT PRIMARY KEY,
    artist_name TEXT NOT NULL,
    spotify_artist_id TEXT,
    raw_genres_json TEXT NOT NULL DEFAULT '[]',
    broad_genres_json TEXT NOT NULL DEFAULT '[]',
    primary_broad_genre TEXT,
    image_url TEXT,
    popularity INTEGER,
    source TEXT,
    enriched_at TEXT
);

CREATE TABLE IF NOT EXISTS track_metadata (
    track_id TEXT PRIMARY KEY,
    track_key TEXT,
    artist_key TEXT,
    spotify_artist_id TEXT,
    duration_ms INTEGER,
    release_date TEXT,
    release_year INTEGER,
    album_image_url TEXT,
    popularity INTEGER,
    source TEXT,
    enriched_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_track_meta_artist ON track_metadata(artist_key);
CREATE INDEX IF NOT EXISTS idx_track_meta_key ON track_metadata(track_key);

-- Local key/value settings (API keys, preferences)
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

-- Cached recommendation bundles (Deezer / Last.fm discovery lookups)
CREATE TABLE IF NOT EXISTS recommendation_cache (
    cache_key TEXT PRIMARY KEY,
    payload_json TEXT NOT NULL,
    fetched_at INTEGER NOT NULL
);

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
"""


def get_connection() -> sqlite3.Connection:
    conn = sqlite3.connect(str(DB_PATH), timeout=30.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    conn.execute("PRAGMA temp_store = MEMORY;")
    conn.execute("PRAGMA cache_size = -32000;")
    conn.execute("PRAGMA mmap_size = 134217728;")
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
    with db_session() as conn:
        conn.executescript(SCHEMA_SQL)
