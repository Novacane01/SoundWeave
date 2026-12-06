import sys
from pathlib import Path

import pytest

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app import analytics as analytics_mod  # noqa: E402
from app import db as db_mod  # noqa: E402


@pytest.fixture()
def temp_db(tmp_path, monkeypatch):
    db_file = tmp_path / "test_search.db"
    rt_file = tmp_path / "test_search_rt.db"
    monkeypatch.setattr(db_mod, "DB_PATH", db_file)
    monkeypatch.setattr(db_mod, "RUNTIME_CACHE_DB_PATH", rt_file)
    db_mod.init_db()
    with db_mod.db_session() as conn:
        conn.execute(
            """
            INSERT INTO datasets (id, name, source_type, created_at, total_rows, music_rows, min_ts, max_ts)
            VALUES (1, 'Search Export', 'folder', '2026-01-01T00:00:00Z', 0, 0, '2020-01-01T00:00:00Z', '2024-12-31T00:00:00Z')
            """
        )
    return db_file


def _insert_stream(
    conn,
    *,
    ts: str,
    artist: str,
    track: str,
    album: str,
    ms_played: int = 180_000,
    media_type: str = "music",
):
    artist_key = artist.strip().lower()
    track_key = f"{artist_key}:::{track.strip().lower()}"
    album_key = f"{artist_key}:::{album.strip().lower()}"
    conn.execute(
        """
        INSERT INTO streams (
            dataset_id, ts, ts_epoch, year, year_month, hour, day_of_week,
            ms_played, media_type, track_name, artist_name, album_name,
            artist_key, track_key, album_key
        ) VALUES (1, ?, 1700000000, ?, ?, 12, 1, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            ts,
            int(ts[:4]),
            ts[:7],
            ms_played,
            media_type,
            track,
            artist,
            album,
            artist_key,
            track_key,
            album_key,
        ),
    )


def test_search_across_artists_tracks_albums_genres_and_ranking(temp_db):
    with db_mod.db_session() as conn:
        conn.execute(
            """
            INSERT INTO rtcache.rt_artist_metadata (artist_key, artist_name, primary_broad_genre, broad_genres_json, raw_genres_json)
            VALUES
                ('radiohead', 'Radiohead', 'Rock', '["Rock", "Indie & Alternative"]', '["art rock", "alternative rock"]'),
                ('tv on the radio', 'TV on the Radio', 'Indie & Alternative', '["Indie & Alternative"]', '["indie rock"]'),
                ('radio dept', 'Radio Dept', 'Indie & Alternative', '["Indie & Alternative"]', '["dream pop", "radio pop"]')
            """
        )
        # Radiohead: 2 plays (prefix match on "radio")
        _insert_stream(conn, ts="2020-02-01T10:00:00Z", artist="Radiohead", track="Weird Fishes", album="In Rainbows")
        _insert_stream(conn, ts="2024-06-01T10:00:00Z", artist="Radiohead", track="Radio Song", album="Radio Sessions")
        # Radio Dept: 5 plays (prefix match on "radio", higher play count -> should beat Radiohead!)
        for i in range(5):
            _insert_stream(conn, ts=f"2023-01-0{i+1}T10:00:00Z", artist="Radio Dept", track="Keen On Boys", album="Lesser Matters")
        # TV on the Radio: 10 plays (mid-string match -> should rank AFTER prefix matches!)
        for i in range(10):
            _insert_stream(conn, ts=f"2022-03-{10+i}T10:00:00Z", artist="TV on the Radio", track="Wolf Like Me", album="Return to Cookie Mountain")
        # Podcast should be excluded from music entity search
        _insert_stream(conn, ts="2024-01-01T10:00:00Z", artist="Radio Podcast", track="Radio Ep", album="Show", media_type="podcast")

    res = analytics_mod.search_entities(dataset_id=1, q="radio", entity_type="all", limit=6)

    assert res["query"] == "radio"
    artist_names = [a["name"] for a in res["artists"]]
    assert artist_names == ["Radio Dept", "Radiohead", "TV on the Radio"]
    assert res["artists"][0]["key"] == "radio dept"
    assert res["artists"][0]["plays"] == 5

    assert [t["name"] for t in res["tracks"]] == ["Radio Song"]
    assert res["tracks"][0]["key"] == "radiohead:::radio song"
    assert res["tracks"][0]["subtitle"] == "Radiohead"

    assert [al["name"] for al in res["albums"]] == ["Radio Sessions"]
    assert res["albums"][0]["key"] == "radiohead:::radio sessions"

    assert [g["name"] for g in res["genres"]] == ["radio pop"]
    assert res["genres"][0]["key"] == "radio pop"

    # Returned keys must resolve cleanly in get_entity_detail
    detail = analytics_mod.get_entity_detail(
        analytics_mod.FilterParams(dataset_id=1),
        entity_type="genre",
        key=res["genres"][0]["key"],
    )
    assert detail["plays"] == 5


def test_http_search_endpoint_contract_and_validation(temp_db):
    from fastapi.testclient import TestClient
    from app.main import app

    with db_mod.db_session() as conn:
        _insert_stream(conn, ts="2021-07-01T10:00:00Z", artist="Crumb", track="Locket", album="Locket EP")

    client = TestClient(app)

    resp = client.get("/api/analytics/search?dataset_id=1&q=locket&entity_type=all&limit=5")
    assert resp.status_code == 200
    body = resp.json()
    assert len(body["tracks"]) == 1
    assert len(body["albums"]) == 1
    assert body["artists"] == []

    # Narrow to tracks only
    tracks_only = client.get("/api/analytics/search?dataset_id=1&q=locket&entity_type=track&limit=5")
    assert tracks_only.status_code == 200
    assert len(tracks_only.json()["tracks"]) == 1
    assert tracks_only.json()["albums"] == []

    # Blank query returns empty groups
    blank = client.get("/api/analytics/search?dataset_id=1&q=%20%20")
    assert blank.status_code == 200
    assert blank.json()["artists"] == []
    assert blank.json()["tracks"] == []

    # Invalid entity_type returns 422
    bad = client.get("/api/analytics/search?dataset_id=1&q=crumb&entity_type=podcast")
    assert bad.status_code == 422
