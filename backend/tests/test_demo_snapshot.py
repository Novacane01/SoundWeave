import json
import sys
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parents[2]
SCRIPTS_DIR = ROOT_DIR / "scripts"
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

import generate_demo_snapshot as gen_mod  # noqa: E402


def _collect_strings(obj):
    if isinstance(obj, str):
        yield obj
    elif isinstance(obj, dict):
        for v in obj.values():
            yield from _collect_strings(v)
    elif isinstance(obj, list):
        for v in obj:
            yield from _collect_strings(v)


def test_generated_demo_snapshot_matches_live_and_static_contracts(tmp_path):
    out_path = tmp_path / "snapshot.json"
    gen_mod.generate_snapshot(out_path)
    snap = json.loads(out_path.read_text(encoding="utf-8"))

    # 1. ADR-0003: zero proprietary CDN URLs persisted anywhere in snapshot
    for s in _collect_strings(snap):
        assert "dzcdn.net" not in s
        assert "scdn.co" not in s
        assert "deezer.com" not in s

    # 2. Live Spotify Habits schema matches SpotifyLiveHabitsResponse
    live_habits = snap["spotify_live"]["habits"]
    assert live_habits["connected"] is True
    assert live_habits["recent_plays_archived"] > 0
    assert len(live_habits["heatmap"]) > 0

    sessions = live_habits["sessions"]
    assert sessions["total_sessions"] > 0
    assert sessions["avg_minutes"] > 0
    assert sessions["longest_minutes"] >= sessions["avg_minutes"]
    assert len(sessions["histogram"]) >= 4
    assert sum(b["sessions"] for b in sessions["histogram"]) == sessions["total_sessions"]

    turnover = live_habits["window_turnover"]
    assert [w["window"] for w in turnover] == ["Last 12 Months", "Last 6 Months", "Last 4 Weeks"]
    for row in turnover:
        assert row["total"] > 0
        assert row["new_since_export"] + row["returning_from_export"] == row["total"]
        assert row["new_vs_12m"] + row["core_12m"] == row["total"]

    rising = live_habits["rising_obsessions"]
    assert len(rising) >= 5
    for item in rising:
        assert item["name"]
        assert item["rank_4w"] >= 1
        assert "rank_12m" in item
        assert "delta" in item
        assert item["status"]
        assert isinstance(item["in_static_dataset"], bool)
        assert item["entity_key"]

    cooling = live_habits["cooling_staples"]
    assert len(cooling) >= 4
    short_term_keys = {a["entity_key"] for a in snap["spotify_live"]["overview"]["short_term"]["top_artists"]}
    for item in cooling:
        assert item["name"]
        assert item["rank_12m"] >= 1
        assert isinstance(item["in_static_dataset"], bool)
        assert isinstance(item["static_plays"], int)
        assert item["entity_key"]
        assert item["entity_key"] not in short_term_keys, f"cooling staple {item['entity_key']} overlaps 4w top artists"

    track_length = live_habits["track_length"]
    assert track_length["avg_seconds"] > 100
    assert track_length["median_seconds"] > 100
    assert 0 <= track_length["explicit_pct"] <= 100
    assert len(track_length["distribution"]) == 5
    assert sum(b["tracks"] for b in track_length["distribution"]) > 0

    saved_lib = live_habits["saved_library"]
    assert saved_lib["total_fetched"] > 0
    assert len(saved_lib["by_month"]) >= 4
    assert len(saved_lib["recent_tracks"]) >= 6
    for rt in saved_lib["recent_tracks"]:
        assert rt["added_at"]
        assert rt["track_name"]
        assert rt["artist_name"]
        assert "album_name" in rt
        assert "image_url" in rt
        assert "spotify_url" in rt

    # 3. Live Spotify Overview matches SpotifyLiveOverview (percentage shares, tracks in decades, popularity_buckets, recently_played)
    for tr in ("short_term", "medium_term", "long_term"):
        ov = snap["spotify_live"]["overview"][tr]
        assert ov["broad_genres"]
        assert ov["broad_genres"][0]["share"] > 1.0  # 0..100 scale, not 0..1 fraction
        assert ov["decades"]
        assert all("tracks" in d and d["tracks"] > 0 for d in ov["decades"])
        assert ov["popularity_buckets"]
        assert sum(b["tracks"] + b["artists"] for b in ov["popularity_buckets"]) > 0
        assert len(ov["recently_played"]) > 0

    # 4. Live Spotify Genres supports broad/subgenre and share/score with full summary fields
    live_genres_map = snap["spotify_live"]["genres_by_key"]
    for key in ("broad:share", "broad:score", "subgenre:share", "subgenre:score"):
        lg = live_genres_map[key]
        assert lg["connected"] is True
        assert len(lg["series"]) > 0
        assert len(lg["timeline"]) == 3
        assert lg["genre_of_the_moment"] is not None
        assert lg["coverage"]["classified_slots"] > 0
        assert lg["coverage"]["total_slots"] >= lg["coverage"]["classified_slots"]
        for s in lg["summary"]:
            assert "share_12m" in s
            assert "share_6m" in s
            assert "share_4w" in s
            assert "delta_4w_vs_12m" in s
            assert "artists" in s
        assert lg["summary"][0]["share_4w"] > 1.0  # 0..100 percentage scale

    # 5. Live Spotify Graphs cover all 6 node_type x edge_mode combos with distinct node types
    live_graphs = snap["spotify_live"]["graphs"]
    for node_type in ("artist", "track", "genre"):
        for edge_mode in ("genre", "era"):
            g = live_graphs[f"{node_type}:{edge_mode}"]
            assert g["connected"] is True
            assert g["node_type"] == node_type
            assert g["edge_mode"] == edge_mode
            assert len(g["nodes"]) > 0
            assert len(g["edges"]) > 0

    # 6. Static Graphs include genre:genre and non_shuffle transition variants
    static_graphs = snap["graphs"]
    assert "genre:genre:deliberate" in static_graphs
    assert len(static_graphs["genre:genre:deliberate"]["nodes"]) > 0
    for nt in ("artist", "track", "genre"):
        assert f"{nt}:transition:non_shuffle" in static_graphs
        assert len(static_graphs[f"{nt}:transition:non_shuffle"]["nodes"]) > 0

    # 7. All 26 roster artists are precomputed in snapshot.entities with non-empty timelines
    for artist_name, _era, _albums in gen_mod.CURATED_ROSTER:
        ent_key = f"artist:{artist_name.lower()}"
        assert ent_key in snap["entities"], f"Missing precomputed artist {ent_key}"
        assert len(snap["entities"][ent_key]["timeline"]) > 0

    # 8. Time Machine includes all 18 combos (including artist:month:plays & genre:month:plays)
    for entity in ("track", "artist", "genre"):
        for gran in ("year", "quarter", "month"):
            for metric in ("hours", "plays"):
                key = f"{entity}:{gran}:{metric}"
                assert key in snap["time_machine"], f"Missing Time Machine combo {key}"
                assert len(snap["time_machine"][key]["periods"]) > 0

    # 9. Recommendations cover every available wildcard & throwback genre + deep_cut items + valid entity_keys
    recs = snap["recommendations"]["export"]
    wc_genres = {it["genre"] for it in recs["shelves"]["wildcard"]["items"]}
    for g in recs["available_wildcard_genres"]:
        assert g in wc_genres, f"No wildcard demo items for genre {g}"
    tb_genres = {it["genre"] for it in recs["shelves"]["throwback"]["items"]}
    for g in recs["available_throwback_genres"]:
        assert g in tb_genres, f"No throwback demo items for genre {g}"
    assert "Electronic" in recs["available_throwback_genres"]
    vibe_novelties = {it["novelty"] for it in recs["shelves"]["vibe"]["items"]}
    assert "deep_cut" in vibe_novelties
    for shelf in recs["shelves"].values():
        for it in shelf["items"]:
            if it["entity_type"] in ("track", "album"):
                assert ":::" in it["entity_key"], f"Expected artist:::title entity_key, got {it['entity_key']}"

    # 10. Albums plays_per_track ranking exists
    assert "albums:plays_per_track" in snap["rankings"]
    assert len(snap["rankings"]["albums:plays_per_track"]["items"]) > 0

    # 11. Habits -> Forgotten Favorites is populated
    assert len(snap["habits"]["forgotten_favorites"]) >= 5

    # 12. Home/Recent and Recommendations differ between Static Export and Live Recent
    export_recent_ts = [p["played_at"] for p in snap["home"]["export"]["recent_plays"][:5]]
    live_recent_ts = [p["played_at"] for p in snap["home"]["live"]["recent_plays"][:5]]
    assert export_recent_ts and live_recent_ts
    assert export_recent_ts != live_recent_ts

    recs_live = snap["recommendations"]["live"]
    assert recs["shelves"]["wildcard"]["active_genre"] != recs_live["shelves"]["wildcard"]["active_genre"]
    assert recs["shelves"]["vibe"]["items"][0]["item_key"] != recs_live["shelves"]["vibe"]["items"][0]["item_key"]
