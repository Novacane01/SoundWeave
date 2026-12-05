import json
import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app import analytics as analytics_mod  # noqa: E402
from app import db as db_mod  # noqa: E402
from app import ingest as ingest_mod  # noqa: E402
from app import taxonomy as taxonomy_mod  # noqa: E402
from tests.test_db_split import _configure_three_tier_paths, _make_gzipped_catalog  # noqa: E402


def _setup_catalog_env(tmp_path, monkeypatch):
    seed_dir = tmp_path / "catalog"
    seed_dir.mkdir(exist_ok=True)
    seed_path = seed_dir / "open_catalog.db.gz"
    _make_gzipped_catalog(
        seed_path,
        artists=[
            {
                "artist_key": "beyoncé",
                "mbid": "859d0860-d480-4efd-970c-c05d5f1776b8",
                "artist_name": "Beyoncé",
                "raw_genres": ["r&b", "pop"],
                "broad_genres": ["R&B & Soul", "Pop"],
                "primary_broad_genre": "R&B & Soul",
                "popularity": 95,
                "lb_listeners": 120000,
                "artist_type": "Person",
                "origin": "Houston, US",
                "active_years": "1997–present",
            },
            {
                "artist_key": "radiohead",
                "mbid": "a74b1b7f-71a5-4011-9441-d0b5e4122711",
                "artist_name": "Radiohead",
                "raw_genres": ["shoegaze", "art rock"],
                "broad_genres": ["Punk & Post-Punk", "Experimental & Avant-Garde"],
                "primary_broad_genre": "Punk & Post-Punk",
                "popularity": 92,
                "lb_listeners": 85000,
            },
        ],
        aliases=[
            ("beyonce", "beyoncé"),
            ("queen bey", "beyoncé"),
        ],
    )
    paths = _configure_three_tier_paths(tmp_path, monkeypatch, seed_path=seed_path)
    monkeypatch.setattr(taxonomy_mod, "GENRE_OVERRIDES_PATH", tmp_path / "data" / "genre_overrides.json")
    db_mod.init_db()
    return paths


def test_resolve_artists_precedence_and_alias_matching(tmp_path, monkeypatch):
    _setup_catalog_env(tmp_path, monkeypatch)

    with db_mod.db_session() as conn:
        # Runtime Cache adds an artist absent from Open Catalog, and overrides popularity for radiohead
        conn.execute(
            """
            INSERT INTO rtcache.rt_artist_metadata (
                artist_key, artist_name, mbid, raw_genres_json, broad_genres_json,
                primary_broad_genre, popularity, source
            ) VALUES
                ('local indie', 'Local Indie', 'mbid-local', '["indie pop"]', '["Indie & Alternative"]',
                 'Indie & Alternative', 24, 'musicbrainz+listenbrainz'),
                ('radiohead', 'Radiohead', 'a74b1b7f-71a5-4011-9441-d0b5e4122711', '["art rock"]', '["Experimental & Avant-Garde"]',
                 'Experimental & Avant-Garde', 99, 'musicbrainz+listenbrainz')
            """
        )
        # Personal Store override beats both Runtime Cache and Open Catalog for genres
        conn.execute(
            """
            INSERT INTO artist_genre_overrides (
                artist_key, raw_genres_json, broad_genres_json, primary_broad_genre, updated_at
            ) VALUES ('radiohead', '["art rock"]', '["Rock"]', 'Rock', '2026-01-01T00:00:00Z')
            """
        )

        resolved = db_mod.resolve_artists(conn, ["beyonce", "queen bey", "radiohead", "local indie", "unknown"])

    # Alias + accent-folded lookup hits Open Catalog
    assert resolved["beyonce"]["artist_name"] == "Beyoncé"
    assert resolved["beyonce"]["primary_broad_genre"] == "R&B & Soul"
    assert resolved["beyonce"]["popularity"] == 95
    assert resolved["beyonce"]["origin"] == "Houston, US"
    assert resolved["queen bey"]["mbid"] == "859d0860-d480-4efd-970c-c05d5f1776b8"

    # Personal override wins on genre while preserving Runtime Cache / Open Catalog popularity
    assert resolved["radiohead"]["primary_broad_genre"] == "Rock"
    assert resolved["radiohead"]["popularity"] == 99

    # Runtime Cache resolves artists missing from Open Catalog
    assert resolved["local indie"]["primary_broad_genre"] == "Indie & Alternative"
    assert resolved["local indie"]["popularity"] == 24

    assert "unknown" not in resolved


def test_ingest_does_not_write_stubs_and_save_overrides_layers_over_immutable_catalog(tmp_path, monkeypatch):
    _setup_catalog_env(tmp_path, monkeypatch)

    export_records = [
        {
            "ts": "2025-02-01T10:00:00Z",
            "ms_played": 200_000,
            "master_metadata_track_name": "Crazy in Love",
            "master_metadata_album_artist_name": "Beyonce",
            "master_metadata_album_album_name": "Dangerously in Love",
            "spotify_track_uri": "spotify:track:t1",
        },
        {
            "ts": "2025-02-02T10:00:00Z",
            "ms_played": 240_000,
            "master_metadata_track_name": "Paranoid Android",
            "master_metadata_album_artist_name": "Radiohead",
            "master_metadata_album_album_name": "OK Computer",
            "spotify_track_uri": "spotify:track:t2",
        },
        {
            "ts": "2025-02-03T10:00:00Z",
            "ms_played": 180_000,
            "master_metadata_track_name": "Garage Jam",
            "master_metadata_album_artist_name": "Basement Band",
            "master_metadata_album_album_name": "Demo",
            "spotify_track_uri": "spotify:track:t3",
        },
    ]
    ds = ingest_mod.ingest_json_streams(
        "My Export",
        [("Streaming_History_Audio_2025.json", json.dumps(export_records).encode("utf-8"))],
    )

    # Ingest MUST NOT insert unenriched stub rows into Runtime Cache or touch Open Catalog
    with db_mod.db_session() as conn:
        assert conn.execute("SELECT COUNT(*) FROM rtcache.rt_artist_metadata").fetchone()[0] == 0

    # Analytics immediately sees Open Catalog genres & popularity via alias matching (Beyonce -> Beyoncé)
    f = analytics_mod.FilterParams(dataset_id=ds["id"])
    rankings = analytics_mod.get_rankings(f, entity="artists", min_plays=1, limit=10)
    by_name = {it["name"]: it for it in rankings["items"]}
    assert by_name["Beyonce"]["primary_genre"] == "R&B & Soul"
    assert by_name["Beyonce"]["popularity"] == 95
    assert by_name["Radiohead"]["primary_genre"] == "Punk & Post-Punk"
    assert by_name["Basement Band"]["primary_genre"] == "Unclassified"

    # Saving personal overrides (both artist_overrides and global tag_to_broad) updates Personal Store only
    taxonomy_mod.save_overrides(
        {
            "artist_overrides": {"beyonce": ["Pop"]},
            "tag_to_broad": {"shoegaze": "Indie & Alternative"},
            "ignored_tags": [],
        }
    )

    rankings_after = analytics_mod.get_rankings(f, entity="artists", min_plays=1, limit=10)
    by_name_after = {it["name"]: it for it in rankings_after["items"]}
    assert by_name_after["Beyonce"]["primary_genre"] == "Pop"
    assert by_name_after["Radiohead"]["primary_genre"] == "Indie & Alternative"

    # Open Catalog MUST remain untouched
    with db_mod.db_session() as conn:
        cat_rh = conn.execute(
            "SELECT primary_broad_genre FROM catalog.catalog_artists WHERE artist_key = 'radiohead'"
        ).fetchone()
        assert cat_rh["primary_broad_genre"] == "Punk & Post-Punk"


def test_popularity_only_runtime_cache_row_does_not_shadow_open_catalog_genres_and_accent_folds_symmetrically(
    tmp_path, monkeypatch
):
    seed_dir = tmp_path / "catalog"
    seed_dir.mkdir(exist_ok=True)
    seed_path = seed_dir / "open_catalog.db.gz"
    _make_gzipped_catalog(
        seed_path,
        artists=[
            {
                "artist_key": "cafe tacvba",
                "mbid": "mbid-cafe",
                "artist_name": "Cafe Tacvba",
                "raw_genres": ["latin rock", "alternative rock"],
                "broad_genres": ["Latin & World", "Indie & Alternative"],
                "primary_broad_genre": "Latin & World",
                "popularity": None,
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
                            "ts": "2025-03-01T12:00:00Z",
                            "ms_played": 200_000,
                            "master_metadata_track_name": "Eres",
                            "master_metadata_album_artist_name": "Café Tacvba",
                            "master_metadata_album_album_name": "Cuatro Caminos",
                            "spotify_track_uri": "spotify:track:ct1",
                        }
                    ]
                ).encode("utf-8"),
            )
        ],
    )

    # Insert a popularity-only Runtime Cache row (default raw_genres_json='[]', primary_broad_genre=NULL)
    with db_mod.db_session() as conn:
        conn.execute(
            """
            INSERT INTO rtcache.rt_artist_metadata (
                artist_key, artist_name, mbid, popularity, lb_listeners, source
            ) VALUES ('café tacvba', 'Café Tacvba', 'mbid-cafe', 72, 3500, 'listenbrainz')
            """
        )
        resolved = db_mod.resolve_artists(conn, ["café tacvba"])

    # Open Catalog genres MUST NOT be shadowed by Runtime Cache's default '[]', and accent-folded SQL must match
    assert resolved["café tacvba"]["primary_broad_genre"] == "Latin & World"
    assert resolved["café tacvba"]["raw_genres"] == ["latin rock", "alternative rock"]
    assert resolved["café tacvba"]["popularity"] == 72

    f = analytics_mod.FilterParams(dataset_id=ds["id"])
    rankings = analytics_mod.get_rankings(f, entity="artists", min_plays=1, limit=10)
    assert rankings["items"][0]["primary_genre"] == "Latin & World"
    assert rankings["items"][0]["raw_genres"] == ["latin rock", "alternative rock"]
    assert rankings["items"][0]["popularity"] == 72

