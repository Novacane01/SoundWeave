import json
import sys
from pathlib import Path

import httpx
import pytest

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app import db as db_mod  # noqa: E402
from app import enrichment as enrichment_mod  # noqa: E402
from app import entity_info as entity_info_mod  # noqa: E402
from app import ingest as ingest_mod  # noqa: E402
from app import popularity as popularity_mod  # noqa: E402
from tests.test_db_split import _configure_three_tier_paths, _make_gzipped_catalog  # noqa: E402


def test_listenbrainz_popularity_scaling_is_monotonic_and_bounded():
    assert popularity_mod.listenbrainz_listeners_to_popularity(0) == 1
    assert popularity_mod.listenbrainz_listeners_to_popularity(1) == 1
    assert popularity_mod.listenbrainz_listeners_to_popularity(10) == 20
    assert popularity_mod.listenbrainz_listeners_to_popularity(100) == 40
    assert popularity_mod.listenbrainz_listeners_to_popularity(1_000) == 60
    assert popularity_mod.listenbrainz_listeners_to_popularity(10_000) == 80
    assert popularity_mod.listenbrainz_listeners_to_popularity(100_000) == 100
    assert popularity_mod.listenbrainz_listeners_to_popularity(500_000) == 100

    assert popularity_mod.listenbrainz_recording_listens_to_popularity(0) == 1
    assert popularity_mod.listenbrainz_recording_listens_to_popularity(1_000) == 50
    assert popularity_mod.listenbrainz_recording_listens_to_popularity(1_000_000) == 100


def test_open_enrichment_writes_only_to_runtime_cache_and_skips_seeded_artists(tmp_path, monkeypatch):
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
                "raw_genres": ["art rock"],
                "broad_genres": ["Experimental & Avant-Garde"],
                "primary_broad_genre": "Experimental & Avant-Garde",
                "popularity": 94,
                "lb_listeners": 85000,
                "artist_type": "Group",
                "origin": "Abingdon, GB",
                "active_years": "1985–present",
            }
        ],
    )
    _configure_three_tier_paths(tmp_path, monkeypatch, seed_path=seed_path)
    db_mod.init_db()

    ds = ingest_mod.ingest_json_streams(
        "Export",
        [
            (
                "Streaming_History_Audio_2025.json",
                json.dumps(
                    [
                        {
                            "ts": "2025-01-01T10:00:00Z",
                            "ms_played": 200_000,
                            "master_metadata_track_name": "Creep",
                            "master_metadata_album_artist_name": "Radiohead",
                            "master_metadata_album_album_name": "Pablo Honey",
                            "spotify_track_uri": "spotify:track:rh1",
                        },
                        {
                            "ts": "2025-01-02T10:00:00Z",
                            "ms_played": 210_000,
                            "master_metadata_track_name": "Starlight Echo",
                            "master_metadata_album_artist_name": "Unknown Indie Trio",
                            "master_metadata_album_album_name": "Debut LP",
                            "spotify_track_uri": "spotify:track:uit1",
                        },
                    ]
                ).encode("utf-8"),
            )
        ],
    )

    called_hosts: list[str] = []

    def fake_handler(request: httpx.Request) -> httpx.Response:
        called_hosts.append(request.url.host)
        url_str = str(request.url)
        if "musicbrainz.org/ws/2/artist" in url_str:
            assert "Radiohead" not in url_str  # Already in Open Catalog!
            return httpx.Response(
                200,
                json={
                    "artists": [
                        {
                            "id": "mbid-uit-1",
                            "name": "Unknown Indie Trio",
                            "score": 100,
                            "type": "Group",
                            "country": "CA",
                            "begin-area": {"name": "Montreal"},
                            "life-span": {"begin": "2019", "ended": False},
                            "tags": [{"name": "dream pop", "count": 5}, {"name": "indie rock", "count": 3}],
                        }
                    ]
                },
            )
        if "api.listenbrainz.org/1/popularity/artist" in url_str:
            return httpx.Response(
                200,
                json=[{"artist_mbid": "mbid-uit-1", "total_user_count": 1000, "total_listen_count": 15000}],
            )
        if "musicbrainz.org/ws/2/recording" in url_str:
            if "Creep" in url_str:
                return httpx.Response(
                    200,
                    json={
                        "recordings": [
                            {
                                "id": "rec-rh-1",
                                "title": "Creep",
                                "score": 100,
                                "length": 238640,
                                "first-release-date": "1992-09-21",
                            }
                        ]
                    },
                )
            return httpx.Response(
                200,
                json={
                    "recordings": [
                        {
                            "id": "rec-uit-1",
                            "title": "Starlight Echo",
                            "score": 100,
                            "length": 215000,
                            "first-release-date": "2021-06-15",
                        }
                    ]
                },
            )
        if "api.listenbrainz.org/1/popularity/recording" in url_str:
            return httpx.Response(
                200,
                json=[
                    {"recording_mbid": "rec-rh-1", "total_listen_count": 1000000, "total_user_count": 50000},
                    {"recording_mbid": "rec-uit-1", "total_listen_count": 1000, "total_user_count": 200},
                ],
            )
        raise AssertionError(f"Unexpected HTTP call: {url_str}")

    transport = httpx.MockTransport(fake_handler)
    real_client_cls = httpx.Client

    def patched_client(*args, **kwargs):
        kwargs["transport"] = transport
        return real_client_cls(*args, **kwargs)

    monkeypatch.setattr(enrichment_mod.httpx, "Client", patched_client)
    monkeypatch.setattr(enrichment_mod.time, "sleep", lambda _s: None)

    mgr = enrichment_mod.EnrichmentManager()
    mgr._run_worker(
        dataset_id=ds["id"],
        providers=["musicbrainz", "listenbrainz", "spotify", "deezer", "itunes"],
        max_artists=10,
        max_tracks=10,
    )

    # Zero Spotify, Deezer, or iTunes requests made
    assert all(h in ("musicbrainz.org", "api.listenbrainz.org") for h in called_hosts)

    with db_mod.db_session() as conn:
        rt_artist = conn.execute(
            "SELECT * FROM rtcache.rt_artist_metadata WHERE artist_key = 'unknown indie trio'"
        ).fetchone()
        assert rt_artist is not None
        assert rt_artist["mbid"] == "mbid-uit-1"
        assert rt_artist["primary_broad_genre"] == "Indie & Alternative"
        assert rt_artist["popularity"] == 60
        assert rt_artist["origin"] == "Montreal, CA"
        assert rt_artist["active_years"] == "2019–present"

        # Radiohead was already in Open Catalog, so Runtime Cache should NOT duplicate it
        assert (
            conn.execute(
                "SELECT COUNT(*) FROM rtcache.rt_artist_metadata WHERE artist_key = 'radiohead'"
            ).fetchone()[0]
            == 0
        )

        # Tracks enriched via MusicBrainz + ListenBrainz into Runtime Cache
        tm_rh = conn.execute("SELECT * FROM rtcache.track_metadata WHERE track_id = 'rh1'").fetchone()
        assert tm_rh is not None
        assert tm_rh["release_year"] == 1992
        assert tm_rh["duration_ms"] == 238640
        assert tm_rh["popularity"] == 100
        assert "musicbrainz" in (tm_rh["source"] or "")


def test_entity_info_hydrates_open_catalog_bio_offline_without_network(tmp_path, monkeypatch):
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
                "primary_broad_genre": "Indie & Alternative",
                "popularity": 94,
                "artist_type": "Group",
                "origin": "Abingdon, GB",
                "active_years": "1985–present",
                "disambiguation": "UK rock band",
            }
        ],
    )
    _configure_three_tier_paths(tmp_path, monkeypatch, seed_path=seed_path)
    db_mod.init_db()

    # Simulate total network failure
    def offline_handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("offline")

    transport = httpx.MockTransport(offline_handler)
    real_client_cls = httpx.Client
    monkeypatch.setattr(
        entity_info_mod.httpx,
        "Client",
        lambda *a, **kw: real_client_cls(*a, **{**kw, "transport": transport}),
    )

    info = entity_info_mod.get_entity_external_info("artist", "radiohead", "Radiohead")
    assert info["origin"] == "Abingdon, GB"
    assert info["active_years"] == "1985–present"
    assert info["artist_type"] == "Group"
    assert info["short_description"] == "UK rock band"
    assert info["links"]["musicbrainz"] == "https://musicbrainz.org/artist/a74b1b7f-71a5-4011-9441-d0b5e4122711"
    assert "Open Catalog" in info["sources"]


def test_ephemeral_deezer_popularity_caches_in_memory_and_never_writes_sqlite(tmp_path, monkeypatch):
    _configure_three_tier_paths(tmp_path, monkeypatch)
    db_mod.init_db()
    popularity_mod.clear_deezer_popularity_cache()

    calls = 0

    def fake_handler(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        q = request.url.params.get("q", "").lower()
        if "saya gray" in q:
            return httpx.Response(200, json={"data": [{"name": "Saya Gray", "nb_fan": 4500}]})
        if "radiohead" in q:
            return httpx.Response(200, json={"data": [{"name": "Radiohead", "nb_fan": 4_500_000}]})
        return httpx.Response(200, json={"data": []})

    transport = httpx.MockTransport(fake_handler)
    real_client_cls = httpx.Client
    monkeypatch.setattr(
        popularity_mod.httpx,
        "Client",
        lambda *a, **kw: real_client_cls(*a, **{**kw, "transport": transport}),
    )

    first = popularity_mod.resolve_ephemeral_deezer_popularity(
        [("saya gray", "Saya Gray"), ("radiohead", "Radiohead")],
        max_lookups=10,
        max_workers=2,
    )
    assert calls == 2
    assert first["saya gray"] < 45
    assert 80 <= first["radiohead"] < 95

    # Second call MUST hit in-memory cache with zero HTTP calls
    second = popularity_mod.resolve_ephemeral_deezer_popularity(
        [("saya gray", "Saya Gray"), ("radiohead", "Radiohead")],
        max_lookups=10,
    )
    assert calls == 2
    assert second == first

    # Zero rows persisted to Runtime Cache
    with db_mod.db_session() as conn:
        assert conn.execute("SELECT COUNT(*) FROM rtcache.rt_artist_metadata").fetchone()[0] == 0

