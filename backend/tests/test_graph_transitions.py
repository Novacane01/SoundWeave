import sys
from pathlib import Path

import pytest

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app import analytics as analytics_mod  # noqa: E402
from app import db as db_mod  # noqa: E402
from app import graph as graph_mod  # noqa: E402


@pytest.fixture()
def temp_db(tmp_path, monkeypatch):
    db_file = tmp_path / "test_graph_transitions.db"
    rt_file = tmp_path / "test_runtime_cache.db"
    monkeypatch.setattr(db_mod, "DB_PATH", db_file)
    monkeypatch.setattr(db_mod, "RUNTIME_CACHE_DB_PATH", rt_file)
    db_mod.init_db()
    with db_mod.db_session() as conn:
        conn.execute(
            """
            INSERT INTO datasets (id, name, source_type, created_at, total_rows, music_rows, min_ts, max_ts)
            VALUES (1, 'Transitions Export', 'folder', '2026-01-01T00:00:00Z', 0, 0, '2024-01-01T00:00:00Z', '2024-12-31T00:00:00Z')
            """
        )
    return db_file


def _insert_play(
    conn,
    *,
    ts_epoch: int,
    artist: str,
    track: str,
    ms_played: int = 180_000,
    shuffle: int = 0,
    reason_start: str = "clickrow",
    skipped: int = 0,
    album: str = "Album",
):
    artist_key = artist.strip().lower()
    track_key = f"{artist_key}:::{track.strip().lower()}"
    album_key = f"{artist_key}:::{album.strip().lower()}"
    conn.execute(
        """
        INSERT INTO streams (
            dataset_id, ts, ts_epoch, year, year_month, hour, day_of_week,
            ms_played, media_type, track_name, artist_name, album_name,
            artist_key, track_key, album_key,
            reason_start, shuffle, skipped
        ) VALUES (1, '2024-05-01T12:00:00Z', ?, 2024, '2024-05', 12, 3, ?, 'music', ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            ts_epoch,
            ms_played,
            track,
            artist,
            album,
            artist_key,
            track_key,
            album_key,
            reason_start,
            shuffle,
            skipped,
        ),
    )


def test_run_collapsing_knower_shuffle_to_crumb_deliberate_and_excludes_shuffled_targets(temp_db):
    base = 1_714_560_000
    with db_mod.db_session() as conn:
        # Session 1: Radiohead album run (3 tracks; 2nd & 3rd auto-advance via trackdone),
        # then deliberate click to Crumb -> should collapse to ONE Radiohead -> Crumb transition.
        _insert_play(conn, ts_epoch=base + 180, artist="Radiohead", track="Track 1", shuffle=0, reason_start="clickrow")
        _insert_play(conn, ts_epoch=base + 360, artist="Radiohead", track="Track 2", shuffle=0, reason_start="trackdone")
        _insert_play(conn, ts_epoch=base + 540, artist="Radiohead", track="Track 3", shuffle=0, reason_start="trackdone")
        _insert_play(conn, ts_epoch=base + 780, artist="Crumb", track="Locket", shuffle=0, reason_start="clickrow")

        # Session 2 (2 hours later): Knower plays on SHUFFLE, listener finishes it, then deliberately clicks Crumb
        # -> Knower -> Crumb SHOULD count in deliberate mode!
        s2 = base + 7_200
        _insert_play(conn, ts_epoch=s2 + 180, artist="Knower", track="Time Traveler", shuffle=1, reason_start="trackdone")
        _insert_play(conn, ts_epoch=s2 + 420, artist="Crumb", track="Ghostride", shuffle=0, reason_start="clickrow")

        # Session 3 (4 hours later): Knower plays on shuffle, then Spotify shuffles to Random Band
        # -> Knower -> Random Band MUST NOT count because target B is shuffled.
        s3 = base + 14_400
        _insert_play(conn, ts_epoch=s3 + 180, artist="Knower", track="Overtime", shuffle=1, reason_start="trackdone")
        _insert_play(conn, ts_epoch=s3 + 360, artist="Random Band", track="Noise", shuffle=1, reason_start="trackdone")
        _insert_play(conn, ts_epoch=s3 + 540, artist="Random Band", track="Noise 2", shuffle=1, reason_start="clickrow")

    f = analytics_mod.FilterParams(dataset_id=1)
    result = graph_mod.build_relationship_graph(
        f,
        node_type="artist",
        edge_mode="transition",
        intent_mode="deliberate",
        min_plays=1,
        min_edge_weight=0.01,
        session_gap_minutes=30,
    )

    assert result["directed"] is True
    assert result["edge_mode"] == "transition"
    assert result["intent_mode"] == "deliberate"

    edges_by_pair = {(e["source"], e["target"]): e for e in result["edges"]}
    assert ("radiohead", "crumb") in edges_by_pair
    assert edges_by_pair[("radiohead", "crumb")]["raw_count"] == 1
    assert edges_by_pair[("radiohead", "crumb")]["share_pct"] == pytest.approx(100.0)

    # Knower (shuffled) -> Crumb (deliberate) counts!
    assert ("knower", "crumb") in edges_by_pair
    assert edges_by_pair[("knower", "crumb")]["raw_count"] == 1

    # No reverse edge and no shuffled target edge
    assert ("crumb", "radiohead") not in edges_by_pair
    assert ("knower", "random band") not in edges_by_pair
    assert ("radiohead", "radiohead") not in edges_by_pair

    # Unified cluster summary names multi-node clusters by their top 2 anchors (no "cluster" suffix)
    multi = [c for c in result["communities"] if c["size"] >= 2]
    assert len(multi) >= 1
    assert " & " in multi[0]["name"]
    assert "cluster" not in multi[0]["name"].lower()
    assert len(multi[0]["top_nodes"]) == 2


def test_deliberate_vs_non_shuffle_and_session_gap_cutoff(temp_db):
    base = 1_714_560_000
    with db_mod.db_session() as conn:
        # A -> B via fwdbtn (non-shuffle): excluded in deliberate, included in non_shuffle
        _insert_play(conn, ts_epoch=base + 180, artist="Artist A", track="A1", shuffle=0, reason_start="clickrow")
        _insert_play(conn, ts_epoch=base + 360, artist="Artist B", track="B1", shuffle=0, reason_start="fwdbtn")
        # B -> C via trackdone (queued / ordered playlist, non-shuffle): excluded in deliberate, included in non_shuffle
        _insert_play(conn, ts_epoch=base + 540, artist="Artist C", track="C1", shuffle=0, reason_start="trackdone")
        # C -> D via backbtn (deliberate replay): included in BOTH modes
        _insert_play(conn, ts_epoch=base + 720, artist="Artist D", track="D1", shuffle=0, reason_start="backbtn")
        # D -> E after 45-minute idle gap (session_gap_minutes=30): excluded in BOTH modes
        _insert_play(conn, ts_epoch=base + 720 + 2880, artist="Artist E", track="E1", shuffle=0, reason_start="clickrow")

    f = analytics_mod.FilterParams(dataset_id=1)

    deliberate = graph_mod.build_relationship_graph(
        f,
        node_type="artist",
        edge_mode="transition",
        intent_mode="deliberate",
        min_plays=1,
        min_edge_weight=0.01,
        session_gap_minutes=30,
    )
    deliberate_pairs = {(e["source"], e["target"]) for e in deliberate["edges"]}
    assert deliberate_pairs == {("artist c", "artist d")}

    non_shuffle = graph_mod.build_relationship_graph(
        f,
        node_type="artist",
        edge_mode="transition",
        intent_mode="non_shuffle",
        min_plays=1,
        min_edge_weight=0.01,
        session_gap_minutes=30,
    )
    non_shuffle_pairs = {(e["source"], e["target"]) for e in non_shuffle["edges"]}
    assert non_shuffle_pairs == {
        ("artist a", "artist b"),
        ("artist b", "artist c"),
        ("artist c", "artist d"),
    }


def test_directed_lift_mutual_opposing_edges_and_shuffle_only_override(temp_db):
    base = 1_714_560_000
    t = base
    with db_mod.db_session() as conn:
        # Globally ubiquitous "Pop Star" gets transitions from many sources (10 inbound total)
        for idx, src in enumerate(["Src1", "Src2", "Src3", "Src4", "Src5", "Src6", "Src7", "Src8"]):
            t += 7200
            _insert_play(conn, ts_epoch=t, artist=src, track=f"S{idx}", shuffle=0, reason_start="clickrow")
            _insert_play(conn, ts_epoch=t + 200, artist="Pop Star", track=f"P{idx}", shuffle=0, reason_start="clickrow")

        # From "Jazz Trio": 2 transitions to Pop Star AND 2 transitions to Niche Synth
        # Niche Synth has low global inbound -> Jazz Trio -> Niche Synth must have higher weight/lift than Jazz Trio -> Pop Star
        for idx in range(2):
            t += 7200
            _insert_play(conn, ts_epoch=t, artist="Jazz Trio", track=f"J{idx}", shuffle=0, reason_start="clickrow")
            _insert_play(conn, ts_epoch=t + 200, artist="Pop Star", track=f"JP{idx}", shuffle=0, reason_start="clickrow")
        for idx in range(2):
            t += 7200
            _insert_play(conn, ts_epoch=t, artist="Jazz Trio", track=f"JN{idx}", shuffle=0, reason_start="clickrow")
            _insert_play(conn, ts_epoch=t + 200, artist="Niche Synth", track=f"N{idx}", shuffle=0, reason_start="clickrow")

        # Mutual reverse edge: Niche Synth -> Jazz Trio (1x)
        t += 7200
        _insert_play(conn, ts_epoch=t, artist="Niche Synth", track="Back1", shuffle=0, reason_start="clickrow")
        _insert_play(conn, ts_epoch=t + 200, artist="Jazz Trio", track="Back2", shuffle=0, reason_start="clickrow")

    # Even with global shuffle_mode="shuffle_only", transition mode overrides it and reports notice flag
    f = analytics_mod.FilterParams(dataset_id=1, shuffle_mode="shuffle_only")
    result = graph_mod.build_relationship_graph(
        f,
        node_type="artist",
        edge_mode="transition",
        intent_mode="deliberate",
        min_plays=1,
        min_edge_weight=0.01,
        session_gap_minutes=30,
    )

    assert result["stats"]["shuffle_filter_overridden"] is True
    edges = {(e["source"], e["target"]): e for e in result["edges"]}
    assert ("jazz trio", "niche synth") in edges
    assert ("niche synth", "jazz trio") in edges
    assert ("jazz trio", "pop star") in edges

    e_niche = edges[("jazz trio", "niche synth")]
    e_pop = edges[("jazz trio", "pop star")]
    e_rev = edges[("niche synth", "jazz trio")]

    assert e_niche["weight"] > e_pop["weight"]
    assert e_niche["lift"] > e_pop["lift"]
    assert e_niche["share_pct"] == pytest.approx(50.0)
    assert e_rev["raw_count"] == 1
    assert e_rev["share_pct"] == pytest.approx(100.0)


def test_http_graph_transition_contract_and_genre_runs(temp_db):
    from fastapi.testclient import TestClient
    from app.main import app

    base = 1_714_560_000
    with db_mod.db_session() as conn:
        conn.execute(
            """
            INSERT INTO rtcache.rt_artist_metadata (artist_key, artist_name, primary_broad_genre, raw_genres_json, broad_genres_json)
            VALUES
                ('knower', 'Knower', 'Jazz & Soul', '["jazz fusion"]', '["Jazz & Soul"]'),
                ('crumb', 'Crumb', 'Indie & Alternative', '["psychedelic pop"]', '["Indie & Alternative"]')
            """
        )
        _insert_play(conn, ts_epoch=base + 180, artist="Knower", track="K1", shuffle=1, reason_start="trackdone")
        _insert_play(conn, ts_epoch=base + 360, artist="Knower", track="K2", shuffle=1, reason_start="trackdone")
        _insert_play(conn, ts_epoch=base + 540, artist="Crumb", track="C1", shuffle=0, reason_start="playbtn")

    client = TestClient(app)
    resp = client.get(
        "/api/analytics/graph?dataset_id=1&node_type=genre&edge_mode=transition&intent_mode=deliberate&min_plays=1&min_edge_weight=0.01&refresh=true"
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["directed"] is True
    assert body["edge_mode"] == "transition"
    assert body["intent_mode"] == "deliberate"
    assert len(body["edges"]) == 1
    assert body["edges"][0]["source"] == "jazz fusion"
    assert body["edges"][0]["target"] == "psychedelic pop"
    assert body["edges"][0]["raw_count"] == 1

    # Legacy alias `edge_mode=session` resolves cleanly to `transition`
    alias_resp = client.get(
        "/api/analytics/graph?dataset_id=1&node_type=artist&edge_mode=session&min_plays=1&min_edge_weight=0.01&refresh=true"
    )
    assert alias_resp.status_code == 200
    assert alias_resp.json()["edge_mode"] == "transition"

    # Invalid intent_mode rejected with 422
    bad = client.get("/api/analytics/graph?dataset_id=1&edge_mode=transition&intent_mode=bogus")
    assert bad.status_code == 422

