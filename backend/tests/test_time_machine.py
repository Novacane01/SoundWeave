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
    db_file = tmp_path / "test_soundweave.db"
    monkeypatch.setattr(db_mod, "DB_PATH", db_file)
    db_mod.init_db()
    with db_mod.db_session() as conn:
        conn.execute(
            """
            INSERT INTO datasets (id, name, source_type, created_at, total_rows, music_rows, min_ts, max_ts)
            VALUES (1, 'Test Export', 'folder', '2026-01-01T00:00:00Z', 0, 0, '2023-01-01T00:00:00Z', '2024-02-01T00:00:00Z')
            """
        )
    return db_file


def _insert_stream(
    conn,
    *,
    ts: str,
    ms_played: int,
    track_name: str,
    artist_name: str,
    album_name: str = "Album",
    track_id: str | None = None,
    media_type: str = "music",
    skipped: int = 0,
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
            track_id, artist_key, track_key, album_key, skipped
        ) VALUES (1, ?, 1700000000, ?, ?, 12, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
            track_id,
            artist_key,
            track_key,
            album_key,
            skipped,
        ),
    )


def test_monthly_oldest_to_newest_skips_empty_and_applies_default_filters(temp_db):
    with db_mod.db_session() as conn:
        # 2023-01: Long Song wins by hours (3600s = 1.0h vs 600s = 0.17h)
        _insert_stream(conn, ts="2023-01-10T10:00:00Z", ms_played=1_800_000, track_name="Long Song", artist_name="Artist A")
        _insert_stream(conn, ts="2023-01-11T10:00:00Z", ms_played=1_800_000, track_name="Long Song", artist_name="Artist A")
        _insert_stream(conn, ts="2023-01-12T10:00:00Z", ms_played=600_000, track_name="Short Song", artist_name="Artist B")
        # 2023-02: only a skipped play, a <30s play, and a podcast -> month should be skipped!
        _insert_stream(conn, ts="2023-02-05T10:00:00Z", ms_played=300_000, track_name="Skipped", artist_name="Artist C", skipped=1)
        _insert_stream(conn, ts="2023-02-06T10:00:00Z", ms_played=15_000, track_name="Too Short", artist_name="Artist C")
        _insert_stream(conn, ts="2023-02-07T10:00:00Z", ms_played=900_000, track_name="Podcast Ep", artist_name="Pod", media_type="podcast")
        # 2023-04: valid month after gap
        _insert_stream(conn, ts="2023-04-02T10:00:00Z", ms_played=720_000, track_name="Spring Track", artist_name="Artist D")

    f = analytics_mod.FilterParams(dataset_id=1)
    result = analytics_mod.get_time_machine(f, granularity="month", metric="hours")

    assert result["granularity"] == "month"
    assert result["metric"] == "hours"
    assert result["total_periods"] == 2
    assert [p["period"] for p in result["periods"]] == ["2023-01", "2023-04"]

    jan = result["periods"][0]
    assert jan["label"] == "January 2023"
    assert jan["short_label"] == "Jan '23"
    assert jan["year"] == 2023
    assert jan["top_track"]["track_name"] == "Long Song"
    assert jan["top_track"]["plays"] == 2
    assert jan["top_track"]["hours"] == pytest.approx(1.0, abs=0.01)
    # 3600s / (3600s + 600s) = 85.7%
    assert jan["top_track"]["share_pct"] == pytest.approx(85.7, abs=0.2)


def test_plays_metric_runners_up_genre_artwork_fallback_and_streaks(temp_db):
    with db_mod.db_session() as conn:
        # Track metadata for track_1, only artist metadata for track_2 (tests fallback)
        conn.execute(
            """
            INSERT INTO track_metadata (track_id, track_key, artist_key, album_image_url)
            VALUES ('tid1', 'artist a:::short banger', 'artist a', 'https://img.example/album1.jpg')
            """
        )
        conn.execute(
            """
            INSERT INTO artist_metadata (artist_key, artist_name, primary_broad_genre, image_url)
            VALUES
                ('artist a', 'Artist A', 'Electronic', 'https://img.example/artistA.jpg'),
                ('artist b', 'Artist B', 'Rock', 'https://img.example/artistB.jpg')
            """
        )
        # 2023-01: Short Banger has 3 plays (180s total), Epic has 1 play (600s total)
        for day in ("01", "02", "03"):
            _insert_stream(
                conn,
                ts=f"2023-01-{day}T10:00:00Z",
                ms_played=60_000,
                track_name="Short Banger",
                artist_name="Artist A",
                track_id="tid1",
            )
        _insert_stream(
            conn,
            ts="2023-01-04T10:00:00Z",
            ms_played=600_000,
            track_name="Epic",
            artist_name="Artist B",
            track_id="tid2",
        )
        # 4 more tracks so we have 6 total -> runners_up should cap at 4 (#2..#5)
        for i in range(4):
            _insert_stream(
                conn,
                ts=f"2023-01-1{i}T10:00:00Z",
                ms_played=50_000 - i * 1000,
                track_name=f"Extra {i}",
                artist_name="Artist B",
            )

        # 2023-02: Short Banger wins AGAIN by plays -> streak_count should be 2
        _insert_stream(
            conn,
            ts="2023-02-01T10:00:00Z",
            ms_played=60_000,
            track_name="Short Banger",
            artist_name="Artist A",
            track_id="tid1",
        )
        _insert_stream(
            conn,
            ts="2023-02-02T10:00:00Z",
            ms_played=60_000,
            track_name="Short Banger",
            artist_name="Artist A",
            track_id="tid1",
        )

    f = analytics_mod.FilterParams(dataset_id=1)

    # By plays: Short Banger wins both months (streak 1 -> 2), uses track_metadata album_image_url
    by_plays = analytics_mod.get_time_machine(f, granularity="month", metric="plays")
    assert by_plays["periods"][0]["top_track"]["track_name"] == "Short Banger"
    assert by_plays["periods"][0]["top_track"]["album_image_url"] == "https://img.example/album1.jpg"
    assert by_plays["periods"][0]["top_track"]["artist_image_url"] == "https://img.example/artistA.jpg"
    assert by_plays["periods"][0]["top_track"]["image_url"] == "https://img.example/album1.jpg"
    assert by_plays["periods"][0]["streak_count"] == 1
    assert by_plays["periods"][1]["top_track"]["track_name"] == "Short Banger"
    assert by_plays["periods"][1]["streak_count"] == 2
    assert len(by_plays["periods"][0]["runners_up"]) == 4
    assert [r["rank"] for r in by_plays["periods"][0]["runners_up"]] == [2, 3, 4, 5]

    # By hours: Epic has no track_metadata album cover, exposes artist_image_url separately so Deezer can take precedence
    by_hours = analytics_mod.get_time_machine(f, granularity="month", metric="hours")
    jan_hours = by_hours["periods"][0]
    assert jan_hours["top_track"]["track_name"] == "Epic"
    assert jan_hours["top_track"]["album_image_url"] is None
    assert jan_hours["top_track"]["artist_image_url"] == "https://img.example/artistB.jpg"
    assert jan_hours["top_track"]["image_url"] == "https://img.example/artistB.jpg"
    assert jan_hours["top_genre"] == "Rock"


def test_quarter_and_year_granularity_rollups(temp_db):
    with db_mod.db_session() as conn:
        _insert_stream(conn, ts="2023-01-10T10:00:00Z", ms_played=300_000, track_name="Winter", artist_name="A")
        _insert_stream(conn, ts="2023-03-10T10:00:00Z", ms_played=400_000, track_name="Winter", artist_name="A")
        _insert_stream(conn, ts="2023-10-10T10:00:00Z", ms_played=900_000, track_name="Autumn", artist_name="B")
        _insert_stream(conn, ts="2024-05-10T10:00:00Z", ms_played=500_000, track_name="Next Year", artist_name="C")

    f = analytics_mod.FilterParams(dataset_id=1)

    q_res = analytics_mod.get_time_machine(f, granularity="quarter", metric="hours")
    assert [p["period"] for p in q_res["periods"]] == ["2023-Q1", "2023-Q4", "2024-Q2"]
    assert q_res["periods"][0]["label"] == "Q1 2023"
    assert q_res["periods"][0]["short_label"] == "Q1 '23"
    assert q_res["periods"][0]["top_track"]["plays"] == 2

    y_res = analytics_mod.get_time_machine(f, granularity="year", metric="hours")
    assert [p["period"] for p in y_res["periods"]] == ["2023", "2024"]
    assert y_res["periods"][0]["label"] == "2023"
    assert y_res["periods"][0]["top_track"]["track_name"] == "Autumn"


def test_http_time_machine_endpoint_contract_and_validation(temp_db):
    from fastapi.testclient import TestClient
    from app.main import app

    with db_mod.db_session() as conn:
        _insert_stream(conn, ts="2023-06-15T10:00:00Z", ms_played=300_000, track_name="Summer Hit", artist_name="Band")

    client = TestClient(app)
    resp = client.get("/api/analytics/time-machine?dataset_id=1&granularity=month&metric=hours&refresh=true")
    assert resp.status_code == 200
    body = resp.json()
    assert body["total_periods"] == 1
    assert body["periods"][0]["top_track"]["track_name"] == "Summer Hit"
    assert "X-Cache" in resp.headers

    bad = client.get("/api/analytics/time-machine?dataset_id=1&granularity=decade&metric=hours")
    assert bad.status_code == 422


def test_artist_and_genre_entity_modes(temp_db):
    with db_mod.db_session() as conn:
        conn.execute(
            """
            INSERT INTO artist_metadata (artist_key, artist_name, primary_broad_genre, image_url)
            VALUES
                ('artist a', 'Artist A', 'Electronic', 'https://img.example/artistA.jpg'),
                ('artist b', 'Artist B', 'Rock', 'https://img.example/artistB.jpg')
            """
        )
        # Artist A has 2 tracks totaling 700s; Artist B has 1 track of 600s
        _insert_stream(conn, ts="2023-05-01T10:00:00Z", ms_played=400_000, track_name="Hit One", artist_name="Artist A")
        _insert_stream(conn, ts="2023-05-02T10:00:00Z", ms_played=300_000, track_name="Hit Two", artist_name="Artist A")
        _insert_stream(conn, ts="2023-05-03T10:00:00Z", ms_played=600_000, track_name="Rock Anthem", artist_name="Artist B")

    f = analytics_mod.FilterParams(dataset_id=1)

    artists = analytics_mod.get_time_machine(f, granularity="month", metric="hours", entity="artist")
    assert artists["entity"] == "artist"
    assert artists["total_periods"] == 1
    top_artist = artists["periods"][0]["top_item"]
    assert top_artist["entity_type"] == "artist"
    assert top_artist["name"] == "Artist A"
    assert top_artist["track_name"] == "Hit One"
    assert top_artist["artist_image_url"] == "https://img.example/artistA.jpg"
    assert artists["periods"][0]["runners_up"][0]["name"] == "Artist B"

    genres = analytics_mod.get_time_machine(f, granularity="month", metric="hours", entity="genre")
    assert genres["entity"] == "genre"
    assert genres["total_periods"] == 1
    top_genre = genres["periods"][0]["top_item"]
    assert top_genre["entity_type"] == "genre"
    assert top_genre["name"] == "Electronic"
    assert top_genre["track_name"] == "Hit One"
    assert genres["periods"][0]["runners_up"][0]["name"] == "Rock"


def test_genre_mode_does_not_leak_losing_track_artwork(temp_db):
    with db_mod.db_session() as conn:
        conn.execute(
            """
            INSERT INTO artist_metadata (artist_key, artist_name, primary_broad_genre, image_url)
            VALUES
                ('all time low', 'All Time Low', 'Indie & Alternative', 'https://img.example/atl.jpg'),
                ('julien baker', 'Julien Baker', 'Indie & Alternative', 'https://img.example/jb.jpg')
            """
        )
        conn.execute(
            """
            INSERT INTO track_metadata (track_id, track_key, artist_key, album_image_url)
            VALUES ('tid_atl', 'all time low:::dear maria', 'all time low', 'https://img.example/atl_album.jpg')
            """
        )
        # All Time Low appears first alphabetically with album cover, but Julien Baker wins with no track_metadata cover
        _insert_stream(conn, ts="2017-10-01T10:00:00Z", ms_played=180_000, track_name="Dear Maria", artist_name="All Time Low", track_id="tid_atl")
        _insert_stream(conn, ts="2017-10-02T10:00:00Z", ms_played=600_000, track_name="Go Home", artist_name="Julien Baker")

    f = analytics_mod.FilterParams(dataset_id=1)
    genres = analytics_mod.get_time_machine(f, granularity="month", metric="hours", entity="genre")
    top = genres["periods"][0]["top_item"]
    assert top["track_name"] == "Go Home"
    assert top["artist_name"] == "Julien Baker"
    assert top["album_image_url"] is None
    assert top["artist_image_url"] == "https://img.example/jb.jpg"



