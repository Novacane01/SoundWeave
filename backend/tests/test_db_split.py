import gzip
import json
import sqlite3
import sys
from pathlib import Path

import pytest

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app import db as db_mod  # noqa: E402


def _make_gzipped_catalog(path: Path, artists: list[dict], aliases: list[tuple[str, str]] | None = None) -> None:
    raw_db = path.with_suffix("")
    conn = sqlite3.connect(str(raw_db))
    conn.executescript(
        """
        CREATE TABLE catalog_artists (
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
        CREATE TABLE catalog_artist_aliases (
            alias_key TEXT PRIMARY KEY,
            artist_key TEXT NOT NULL
        );
        CREATE INDEX idx_catalog_aliases_target ON catalog_artist_aliases(artist_key);
        CREATE TABLE catalog_meta (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );
        """
    )
    for a in artists:
        conn.execute(
            """
            INSERT INTO catalog_artists (
                artist_key, mbid, artist_name, raw_genres_json, broad_genres_json,
                primary_broad_genre, popularity, lb_listeners, artist_type, origin,
                active_years, disambiguation
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                a["artist_key"],
                a["mbid"],
                a["artist_name"],
                json.dumps(a.get("raw_genres", [])),
                json.dumps(a.get("broad_genres", [])),
                a.get("primary_broad_genre"),
                a.get("popularity"),
                a.get("lb_listeners"),
                a.get("artist_type"),
                a.get("origin"),
                a.get("active_years"),
                a.get("disambiguation"),
            ),
        )
    for alias_key, target_key in (aliases or []):
        conn.execute(
            "INSERT INTO catalog_artist_aliases (alias_key, artist_key) VALUES (?, ?)",
            (alias_key, target_key),
        )
    conn.execute("INSERT INTO catalog_meta (key, value) VALUES ('artist_count', ?)", (str(len(artists)),))
    conn.commit()
    conn.close()

    with raw_db.open("rb") as src, gzip.open(path, "wb") as dst:
        dst.write(src.read())
    raw_db.unlink()


def _configure_three_tier_paths(tmp_path: Path, monkeypatch, seed_path: Path | None = None):
    data_dir = tmp_path / "data"
    data_dir.mkdir(parents=True, exist_ok=True)
    personal = data_dir / "personal.db"
    rtcache = data_dir / "runtime_cache.db"
    catalog = data_dir / "open_catalog.db"
    legacy = data_dir / "spotify_stats.db"
    seed = seed_path or (tmp_path / "catalog" / "open_catalog.db.gz")
    monkeypatch.setattr(db_mod, "PERSONAL_DB_PATH", personal)
    monkeypatch.setattr(db_mod, "DB_PATH", personal)
    monkeypatch.setattr(db_mod, "RUNTIME_CACHE_DB_PATH", rtcache)
    monkeypatch.setattr(db_mod, "OPEN_CATALOG_DB_PATH", catalog)
    monkeypatch.setattr(db_mod, "OPEN_CATALOG_SEED_PATH", seed)
    monkeypatch.setattr(db_mod, "LEGACY_DB_PATH", legacy)
    return {
        "personal": personal,
        "rtcache": rtcache,
        "catalog": catalog,
        "legacy": legacy,
        "seed": seed,
    }


def test_init_db_extracts_gzipped_open_catalog_and_enforces_readonly(tmp_path, monkeypatch):
    seed_dir = tmp_path / "catalog"
    seed_dir.mkdir()
    seed_path = seed_dir / "open_catalog.db.gz"
    _make_gzipped_catalog(
        seed_path,
        artists=[
            {
                "artist_key": "radiohead",
                "mbid": "a74b1b7f-71a5-4011-9441-d0b5e4122711",
                "artist_name": "Radiohead",
                "raw_genres": ["alternative rock", "art rock"],
                "broad_genres": ["Indie & Alternative", "Experimental & Avant-Garde"],
                "primary_broad_genre": "Indie & Alternative",
                "popularity": 94,
                "lb_listeners": 85000,
                "artist_type": "Group",
                "origin": "Abingdon, GB",
                "active_years": "1985–present",
                "disambiguation": "UK rock band",
            }
        ],
    )
    paths = _configure_three_tier_paths(tmp_path, monkeypatch, seed_path=seed_path)

    db_mod.init_db()

    assert paths["personal"].exists()
    assert paths["rtcache"].exists()
    assert paths["catalog"].exists()

    with db_mod.db_session() as conn:
        row = conn.execute(
            "SELECT artist_name, primary_broad_genre, popularity, origin FROM catalog.catalog_artists WHERE artist_key = 'radiohead'"
        ).fetchone()
        assert row is not None
        assert row["artist_name"] == "Radiohead"
        assert row["primary_broad_genre"] == "Indie & Alternative"
        assert row["popularity"] == 94
        assert row["origin"] == "Abingdon, GB"

        # Open Catalog MUST be read-only at SQLite engine level
        with pytest.raises(sqlite3.OperationalError):
            conn.execute(
                "UPDATE catalog.catalog_artists SET popularity = 1 WHERE artist_key = 'radiohead'"
            )


def test_init_db_migrates_legacy_personal_tables_without_copying_proprietary_metadata(tmp_path, monkeypatch):
    paths = _configure_three_tier_paths(tmp_path, monkeypatch)

    # Create a legacy single-file spotify_stats.db containing both personal and proprietary data
    legacy = sqlite3.connect(str(paths["legacy"]))
    legacy.executescript(
        """
        CREATE TABLE datasets (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL UNIQUE,
            source_type TEXT NOT NULL DEFAULT 'folder',
            created_at TEXT NOT NULL,
            total_rows INTEGER NOT NULL DEFAULT 0,
            music_rows INTEGER NOT NULL DEFAULT 0,
            min_ts TEXT,
            max_ts TEXT
        );
        CREATE TABLE streams (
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
            platform TEXT
        );
        CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE spotify_accounts (
            spotify_user_id TEXT PRIMARY KEY,
            display_name TEXT,
            access_token TEXT NOT NULL,
            expires_at INTEGER NOT NULL,
            connected_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            is_active INTEGER NOT NULL DEFAULT 1
        );
        CREATE TABLE artist_metadata (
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
        CREATE TABLE track_metadata (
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
        """
    )
    legacy.execute(
        "INSERT INTO datasets (id, name, created_at, total_rows, music_rows) VALUES (1, 'Legacy Export', '2026-01-01T00:00:00Z', 1, 1)"
    )
    legacy.execute(
        """
        INSERT INTO streams (
            dataset_id, ts, ts_epoch, year, year_month, hour, day_of_week,
            ms_played, media_type, track_name, artist_name, album_name,
            track_id, artist_key, track_key, album_key
        ) VALUES (1, '2025-05-01T12:00:00Z', 1746100800, 2025, '2025-05', 12, 3,
                  210000, 'music', 'Paranoid Android', 'Radiohead', 'OK Computer',
                  'tid123', 'radiohead', 'radiohead:::paranoid android', 'radiohead:::ok computer')
        """
    )
    legacy.execute("INSERT INTO app_settings (key, value) VALUES ('spotify_client_id', 'secret-client-id')")
    legacy.execute(
        "INSERT INTO spotify_accounts (spotify_user_id, display_name, access_token, expires_at, connected_at, updated_at) "
        "VALUES ('u1', 'Kirby', 'tok123', 9999999999, '2026-01-01', '2026-01-01')"
    )
    legacy.execute(
        "INSERT INTO artist_metadata (artist_key, artist_name, image_url, popularity, source) "
        "VALUES ('radiohead', 'Radiohead', 'https://cdn-images.dzcdn.net/legacy.jpg', 85, 'deezer')"
    )
    legacy.execute(
        "INSERT INTO track_metadata (track_id, track_key, artist_key, album_image_url, source) "
        "VALUES ('tid123', 'radiohead:::paranoid android', 'radiohead', 'https://i.scdn.co/legacy.jpg', 'spotify')"
    )
    legacy.commit()
    legacy.close()

    db_mod.init_db()

    # Legacy DB must remain intact as a backup
    assert paths["legacy"].exists()

    with db_mod.db_session() as conn:
        assert conn.execute("SELECT COUNT(*) FROM datasets").fetchone()[0] == 1
        assert conn.execute("SELECT COUNT(*) FROM streams").fetchone()[0] == 1
        assert conn.execute("SELECT value FROM app_settings WHERE key = 'spotify_client_id'").fetchone()[0] == "secret-client-id"
        assert conn.execute("SELECT access_token FROM spotify_accounts WHERE spotify_user_id = 'u1'").fetchone()[0] == "tok123"

        # Runtime Cache must start clean — zero legacy Deezer/Spotify rows carried over
        assert conn.execute("SELECT COUNT(*) FROM rtcache.rt_artist_metadata").fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM rtcache.track_metadata").fetchone()[0] == 0


def test_runtime_cache_can_be_wiped_and_recreated_without_affecting_personal_or_catalog(tmp_path, monkeypatch):
    paths = _configure_three_tier_paths(tmp_path, monkeypatch)
    db_mod.init_db()

    with db_mod.db_session() as conn:
        conn.execute(
            "INSERT INTO datasets (name, created_at, total_rows, music_rows) VALUES ('Keep Me', '2026-01-01', 0, 0)"
        )
        conn.execute(
            """
            INSERT INTO rtcache.rt_artist_metadata (
                artist_key, artist_name, primary_broad_genre, popularity, source
            ) VALUES ('niche act', 'Niche Act', 'Rock', 12, 'musicbrainz+listenbrainz')
            """
        )

    # Wipe Runtime Cache completely (including any WAL/SHM sidecars)
    for p in paths["rtcache"].parent.glob("runtime_cache.db*"):
        p.unlink()

    db_mod.init_db()

    with db_mod.db_session() as conn:
        assert conn.execute("SELECT name FROM datasets").fetchone()[0] == "Keep Me"
        assert conn.execute("SELECT COUNT(*) FROM rtcache.rt_artist_metadata").fetchone()[0] == 0


def test_ejecting_last_dataset_cascades_streams_and_suppresses_auto_reingest(tmp_path, monkeypatch):
    from fastapi.testclient import TestClient
    from app import ingest as ingest_mod
    from app.main import app

    _configure_three_tier_paths(tmp_path, monkeypatch)
    db_mod.init_db()

    # Create a default history folder on disk to confirm auto-ingest stays suppressed after eject
    hist_dir = tmp_path / "Spotify Extended Streaming History"
    hist_dir.mkdir()
    (hist_dir / "Streaming_History_Audio_2025.json").write_text(
        json.dumps([
            {
                "ts": "2025-01-01T10:00:00Z",
                "ms_played": 200_000,
                "master_metadata_track_name": "Song A",
                "master_metadata_album_artist_name": "Artist A",
                "master_metadata_album_album_name": "Album A",
                "spotify_track_uri": "spotify:track:ta1",
            }
        ]),
        encoding="utf-8",
    )
    monkeypatch.setattr(ingest_mod, "DEFAULT_HISTORY_DIR", hist_dir)

    ds = ingest_mod.ensure_default_dataset()
    assert ds is not None

    client = TestClient(app)
    resp = client.delete(f"/api/datasets/{ds['id']}")
    assert resp.status_code == 200
    assert resp.json()["remaining"] == 0

    with db_mod.db_session() as conn:
        assert conn.execute("SELECT COUNT(*) FROM datasets").fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM streams").fetchone()[0] == 0

    # Calling ensure_default_dataset() on next boot must NOT silently re-import the ejected dataset
    assert ingest_mod.ensure_default_dataset() is None

