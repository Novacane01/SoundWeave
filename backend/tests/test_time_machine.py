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
        conn.execute(
            """
            INSERT INTO rtcache.rt_artist_metadata (artist_key, artist_name, primary_broad_genre)
            VALUES
                ('artist a', 'Artist A', 'Electronic'),
                ('artist b', 'Artist B', 'Rock')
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

    # By plays: Short Banger wins both months (streak 1 -> 2), emits lazy track & artist artwork endpoints
    by_plays = analytics_mod.get_time_machine(f, granularity="month", metric="plays")
    assert by_plays["periods"][0]["top_track"]["track_name"] == "Short Banger"
    assert by_plays["periods"][0]["top_track"]["album_image_url"] == "/api/artwork/image?type=track&name=Short+Banger&artist=Artist+A"
    assert by_plays["periods"][0]["top_track"]["artist_image_url"] == "/api/artwork/image?type=artist&name=Artist+A"
    assert by_plays["periods"][0]["top_track"]["image_url"] == "/api/artwork/image?type=track&name=Short+Banger&artist=Artist+A"
    assert by_plays["periods"][0]["streak_count"] == 1
    assert by_plays["periods"][1]["top_track"]["track_name"] == "Short Banger"
    assert by_plays["periods"][1]["streak_count"] == 2
    assert len(by_plays["periods"][0]["runners_up"]) == 4
    assert [r["rank"] for r in by_plays["periods"][0]["runners_up"]] == [2, 3, 4, 5]

    # By hours: Epic wins and exposes lazy track + artist artwork URLs separately
    by_hours = analytics_mod.get_time_machine(f, granularity="month", metric="hours")
    jan_hours = by_hours["periods"][0]
    assert jan_hours["top_track"]["track_name"] == "Epic"
    assert jan_hours["top_track"]["album_image_url"] == "/api/artwork/image?type=track&name=Epic&artist=Artist+B"
    assert jan_hours["top_track"]["artist_image_url"] == "/api/artwork/image?type=artist&name=Artist+B"
    assert jan_hours["top_track"]["image_url"] == "/api/artwork/image?type=track&name=Epic&artist=Artist+B"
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
            INSERT INTO rtcache.rt_artist_metadata (artist_key, artist_name, primary_broad_genre)
            VALUES
                ('artist a', 'Artist A', 'Electronic'),
                ('artist b', 'Artist B', 'Rock')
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
    assert top_artist["artist_image_url"] == "/api/artwork/image?type=artist&name=Artist+A"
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
            INSERT INTO rtcache.rt_artist_metadata (artist_key, artist_name, primary_broad_genre)
            VALUES
                ('all time low', 'All Time Low', 'Indie & Alternative'),
                ('julien baker', 'Julien Baker', 'Indie & Alternative')
            """
        )
        # All Time Low appears first alphabetically, but Julien Baker wins by hours
        _insert_stream(conn, ts="2017-10-01T10:00:00Z", ms_played=180_000, track_name="Dear Maria", artist_name="All Time Low", track_id="tid_atl")
        _insert_stream(conn, ts="2017-10-02T10:00:00Z", ms_played=600_000, track_name="Go Home", artist_name="Julien Baker")

    f = analytics_mod.FilterParams(dataset_id=1)
    genres = analytics_mod.get_time_machine(f, granularity="month", metric="hours", entity="genre")
    top = genres["periods"][0]["top_item"]
    assert top["track_name"] == "Go Home"
    assert top["artist_name"] == "Julien Baker"
    assert top["album_image_url"] == "/api/artwork/image?type=track&name=Go+Home&artist=Julien+Baker"
    assert top["artist_image_url"] == "/api/artwork/image?type=artist&name=Julien+Baker"


def test_artist_mode_separates_featured_artist_genre_from_period_top_genre_and_drops_duplicate_subtitle(temp_db):
    with db_mod.db_session() as conn:
        conn.execute(
            """
            INSERT INTO rtcache.rt_artist_metadata (artist_key, artist_name, primary_broad_genre)
            VALUES
                ('dance gavin dance', 'Dance Gavin Dance', 'Punk & Post-Punk'),
                ('indie act 1', 'Indie Act 1', 'Indie & Alternative'),
                ('indie act 2', 'Indie Act 2', 'Indie & Alternative')
            """
        )
        # Dance Gavin Dance is #1 individual artist (1.2h), while Indie & Alternative dominates overall (2.0h)
        _insert_stream(conn, ts="2022-08-01T10:00:00Z", ms_played=4_320_000, track_name="Times New Roman", artist_name="Dance Gavin Dance")
        _insert_stream(conn, ts="2022-08-02T10:00:00Z", ms_played=3_600_000, track_name="Indie Song 1", artist_name="Indie Act 1")
        _insert_stream(conn, ts="2022-08-03T10:00:00Z", ms_played=3_600_000, track_name="Indie Song 2", artist_name="Indie Act 2")

    f = analytics_mod.FilterParams(dataset_id=1)
    res = analytics_mod.get_time_machine(f, granularity="month", metric="hours", entity="artist")
    aug = res["periods"][0]
    assert aug["top_genre"] == "Indie & Alternative"
    assert aug["top_item"]["name"] == "Dance Gavin Dance"
    assert aug["top_item"]["primary_genre"] == "Punk & Post-Punk"
    assert aug["top_item"]["subtitle"] == "Top track: Times New Roman"
    assert aug["top_item"]["secondary_label"] == ""


def test_genre_timeline_parent_genre_strictly_filters_subgenres_and_omits_unmapped(temp_db):
    import json

    with db_mod.db_session() as conn:
        conn.execute(
            """
            INSERT INTO rtcache.rt_artist_metadata
                (artist_key, artist_name, raw_genres_json, broad_genres_json, primary_broad_genre)
            VALUES
                ('dance gavin dance', 'Dance Gavin Dance', ?, ?, 'Punk & Post-Punk'),
                ('manual band', 'Manual Band', ?, ?, 'Punk & Post-Punk')
            """,
            (
                json.dumps(["pop", "post-hardcore", "math rock"]),
                json.dumps(["Punk & Post-Punk", "Experimental & Avant-Garde", "Pop"]),
                json.dumps(["swancore"]),  # unmapped tag, no qualifying Punk & Post-Punk subgenre
                json.dumps(["Punk & Post-Punk"]),
            ),
        )
        _insert_stream(conn, ts="2023-01-10T10:00:00Z", ms_played=3_600_000, track_name="Song 1", artist_name="Dance Gavin Dance")
        _insert_stream(conn, ts="2023-01-11T10:00:00Z", ms_played=1_800_000, track_name="Song 2", artist_name="Manual Band")

    f = analytics_mod.FilterParams(dataset_id=1)
    res = analytics_mod.get_genre_timeline(
        f,
        granularity="year",
        level="subgenre",
        parent_genre="Punk & Post-Punk",
        value_mode="hours",
        top_n=8,
        include_unclassified=False,
    )
    assert res["series"] == ["post-hardcore"]
    assert [s["genre"] for s in res["summary"]] == ["post-hardcore"]
    assert res["summary"][0]["value"] == pytest.approx(1.0, abs=0.01)


def test_live_genre_timeline_parent_genre_strictly_filters_subgenres(temp_db, monkeypatch):
    from app import spotify_live as live_mod

    fake_snapshot = {
        "fetched_at": 1700000000,
        "top_artists": {
            "short_term": [
                {"id": "a1", "name": "Dance Gavin Dance", "genres": ["pop", "post-hardcore", "math rock"]},
                {"id": "a2", "name": "Unmapped Punk", "genres": ["swancore"]},
            ],
            "medium_term": [],
            "long_term": [],
        },
        "top_tracks": {"short_term": [], "medium_term": [], "long_term": []},
    }
    monkeypatch.setattr(live_mod, "_get_active_account_row", lambda: {"spotify_user_id": "test-user"})
    monkeypatch.setattr(live_mod, "_fetch_raw_snapshot", lambda uid, refresh=False: (fake_snapshot, 1700000000, True))

    res = live_mod.get_live_genre_timeline(
        level="subgenre",
        parent_genre="Punk & Post-Punk",
        value_mode="share",
        top_n=8,
        include_unclassified=False,
    )
    assert res["series"] == ["post-hardcore"]
    assert [s["genre"] for s in res["summary"]] == ["post-hardcore"]



