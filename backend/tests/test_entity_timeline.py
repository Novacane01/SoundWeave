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
    db_file = tmp_path / "test_entity_timeline.db"
    monkeypatch.setattr(db_mod, "DB_PATH", db_file)
    db_mod.init_db()
    with db_mod.db_session() as conn:
        conn.execute(
            """
            INSERT INTO datasets (id, name, source_type, created_at, total_rows, music_rows, min_ts, max_ts)
            VALUES (1, 'Test Export', 'folder', '2026-01-01T00:00:00Z', 0, 0, '2022-01-01T00:00:00Z', '2025-12-31T00:00:00Z')
            """
        )
    return db_file


def _insert_stream(
    conn,
    *,
    ts: str,
    ms_played: int = 180_000,
    track_name: str = "Track A",
    artist_name: str = "Artist A",
    album_name: str = "Album A",
    media_type: str = "music",
    skipped: int = 0,
    shuffle: int = 0,
):
    year = int(ts[:4])
    year_month = ts[:7]
    artist_key = artist_name.strip().lower()
    track_key = f"{artist_key}:::{track_name.strip().lower()}"
    album_key = f"{artist_key}:::{album_name.strip().lower()}"
    conn.execute(
        """
        INSERT INTO streams (
            dataset_id, ts, ts_epoch, year, year_month, hour, day_of_week,
            ms_played, media_type, track_name, artist_name, album_name,
            track_id, artist_key, track_key, album_key, skipped, shuffle
        ) VALUES (1, ?, 1700000000, ?, ?, 12, 1, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?)
        """,
        (
            ts,
            year,
            year_month,
            ms_played,
            media_type,
            track_name,
            artist_name,
            album_name,
            artist_key,
            track_key,
            album_key,
            skipped,
            shuffle,
        ),
    )


def test_entity_detail_zero_fills_monthly_gaps_between_first_and_last_played(temp_db):
    with db_mod.db_session() as conn:
        # Artist spans > 7 months (2023-01 to 2023-10) with zero-play gap months in between
        _insert_stream(conn, ts="2023-01-15T10:00:00Z", ms_played=360_000, track_name="Song 1", artist_name="Gap Band")
        _insert_stream(conn, ts="2023-01-20T10:00:00Z", ms_played=360_000, track_name="Song 1", artist_name="Gap Band")
        _insert_stream(conn, ts="2023-10-05T10:00:00Z", ms_played=180_000, track_name="Song 2", artist_name="Gap Band")

    f = analytics_mod.FilterParams(dataset_id=1, start_date="2022-01-01", end_date="2025-12-31")
    detail = analytics_mod.get_entity_detail(f, entity_type="artist", key="gap band")

    assert detail["timeline_granularity"] == "month"
    keys = [b["bucket_key"] for b in detail["timeline"]]
    # Must span only first_played (2023-01) -> last_played (2023-10), zero-filling Feb..Sep
    assert keys == [
        "2023-01",
        "2023-02",
        "2023-03",
        "2023-04",
        "2023-05",
        "2023-06",
        "2023-07",
        "2023-08",
        "2023-09",
        "2023-10",
    ]
    assert detail["timeline"][0]["plays"] == 2
    assert detail["timeline"][0]["start_date"] == "2023-01-01"
    assert detail["timeline"][0]["end_date"] == "2023-01-31"
    assert detail["timeline"][1]["plays"] == 0
    assert detail["timeline"][1]["hours"] == 0.0
    assert detail["timeline"][-1]["plays"] == 1
    assert detail["timeline"][-1]["start_date"] == "2023-10-01"
    assert detail["timeline"][-1]["end_date"] == "2023-10-31"


def test_timeline_slice_filters_genre_top_artists_kpis_and_auto_refines_granularity(temp_db):
    with db_mod.db_session() as conn:
        conn.execute(
            """
            INSERT INTO rtcache.rt_artist_metadata (artist_key, artist_name, primary_broad_genre, broad_genres_json, raw_genres_json)
            VALUES
                ('alpha', 'Alpha', 'Indie', '["Indie"]', '["indie rock"]'),
                ('beta', 'Beta', 'Indie', '["Indie"]', '["indie pop"]')
            """
        )
        # Jan 2024: Alpha dominates (3 plays, 1 skipped attempt)
        _insert_stream(conn, ts="2024-01-05T10:00:00Z", ms_played=300_000, track_name="A1", artist_name="Alpha", shuffle=1)
        _insert_stream(conn, ts="2024-01-06T10:00:00Z", ms_played=300_000, track_name="A2", artist_name="Alpha", shuffle=1)
        _insert_stream(conn, ts="2024-01-10T10:00:00Z", ms_played=300_000, track_name="A1", artist_name="Alpha", shuffle=0)
        _insert_stream(conn, ts="2024-01-12T10:00:00Z", ms_played=10_000, track_name="A3", artist_name="Alpha", skipped=1)
        # Mar 2024: Beta dominates (2 plays, 0 skipped)
        _insert_stream(conn, ts="2024-03-04T10:00:00Z", ms_played=180_000, track_name="B1", artist_name="Beta", shuffle=0)
        _insert_stream(conn, ts="2024-03-06T10:00:00Z", ms_played=180_000, track_name="B2", artist_name="Beta", shuffle=1)

    f = analytics_mod.FilterParams(dataset_id=1)

    # 1. Single-month slice (31 days -> daily granularity): March 2024 should show only Beta
    mar = analytics_mod.get_entity_timeline_slice(
        f, entity_type="genre", key="Indie", slice_start="2024-03-01", slice_end="2024-03-31"
    )
    assert mar["granularity"] == "day"
    assert len(mar["timeline"]) == 31
    assert mar["plays"] == 2
    assert mar["hours"] == pytest.approx(0.1, abs=0.01)
    assert mar["skip_rate"] == 0.0
    assert mar["shuffle_rate"] == pytest.approx(0.5, abs=0.01)
    assert mar["children_type"] == "artist"
    assert [c["name"] for c in mar["top_children"]] == ["Beta"]
    assert mar["top_children"][0]["plays"] == 2
    assert mar["peak_plays"] == 1

    # 2. Multi-month slice (~3 months = 91 days -> weekly granularity): Jan 1 - Mar 31, 2024
    q1 = analytics_mod.get_entity_timeline_slice(
        f, entity_type="genre", key="Indie", slice_start="2024-01-01", slice_end="2024-03-31"
    )
    assert q1["granularity"] == "week"
    assert q1["plays"] == 5
    # 1 skipped out of 6 total attempts in Q1 -> 1/6 = 0.167
    assert q1["skip_rate"] == pytest.approx(1 / 6, abs=0.005)
    assert [c["name"] for c in q1["top_children"]] == ["Alpha", "Beta"]
    # First and last week buckets must stay clipped to [2024-01-01, 2024-03-31]
    assert q1["timeline"][0]["start_date"] == "2024-01-01"
    assert q1["timeline"][-1]["end_date"] == "2024-03-31"


def test_timeline_slice_artist_album_track_zero_play_and_global_filter_clipping(temp_db):
    with db_mod.db_session() as conn:
        _insert_stream(conn, ts="2024-02-02T10:00:00Z", ms_played=240_000, track_name="Winter Song", artist_name="Solo", album_name="Seasons")
        _insert_stream(conn, ts="2024-07-04T10:00:00Z", ms_played=360_000, track_name="Summer Hit", artist_name="Solo", album_name="Seasons")
        _insert_stream(conn, ts="2024-07-05T10:00:00Z", ms_played=360_000, track_name="Summer Hit", artist_name="Solo", album_name="Seasons")

    # Global Filter restricts to 2024-03-01 .. 2024-12-31 (excludes Feb Winter Song)
    f = analytics_mod.FilterParams(dataset_id=1, start_date="2024-03-01", end_date="2024-12-31")

    # Artist sliced across the whole year should be clipped to Global Filter -> only Summer Hit
    artist_slice = analytics_mod.get_entity_timeline_slice(
        f, entity_type="artist", key="solo", slice_start="2024-01-01", slice_end="2024-12-31"
    )
    assert artist_slice["slice_start"] == "2024-03-01"
    assert artist_slice["slice_end"] == "2024-12-31"
    assert artist_slice["plays"] == 2
    assert [c["name"] for c in artist_slice["top_children"]] == ["Summer Hit"]

    # Album behaves like Artist (returns Top Tracks)
    album_slice = analytics_mod.get_entity_timeline_slice(
        f, entity_type="album", key="solo:::seasons", slice_start="2024-07-01", slice_end="2024-07-31"
    )
    assert album_slice["children_type"] == "track"
    assert [c["name"] for c in album_slice["top_children"]] == ["Summer Hit"]

    # Track filters KPIs with empty top_children
    track_slice = analytics_mod.get_entity_timeline_slice(
        f, entity_type="track", key="solo:::summer hit", slice_start="2024-07-04", slice_end="2024-07-04"
    )
    assert track_slice["plays"] == 1
    assert track_slice["hours"] == pytest.approx(0.1, abs=0.01)
    assert track_slice["top_children"] == []

    # Zero-play slice (May 2024) still returns zero-filled daily buckets and empty top_children
    empty_slice = analytics_mod.get_entity_timeline_slice(
        f, entity_type="artist", key="solo", slice_start="2024-05-01", slice_end="2024-05-10"
    )
    assert empty_slice["plays"] == 0
    assert empty_slice["hours"] == 0.0
    assert empty_slice["peak_label"] is None
    assert empty_slice["peak_plays"] == 0
    assert empty_slice["top_children"] == []
    assert len(empty_slice["timeline"]) == 10
    assert all(b["plays"] == 0 for b in empty_slice["timeline"])


def test_http_entity_timeline_slice_endpoint(temp_db):
    from fastapi.testclient import TestClient
    from app.main import app

    with db_mod.db_session() as conn:
        _insert_stream(conn, ts="2024-06-10T10:00:00Z", ms_played=180_000, track_name="June Track", artist_name="HTTP Band")
        _insert_stream(conn, ts="2024-06-12T10:00:00Z", ms_played=180_000, track_name="June Track", artist_name="HTTP Band")

    client = TestClient(app)
    resp = client.get(
        "/api/analytics/entity/timeline-slice",
        params={
            "dataset_id": 1,
            "entity_type": "artist",
            "key": "http band",
            "slice_start": "2024-06-01",
            "slice_end": "2024-06-30",
        },
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["granularity"] == "day"
    assert body["plays"] == 2
    assert len(body["timeline"]) == 30
    assert body["top_children"][0]["name"] == "June Track"


