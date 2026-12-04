import json
import sys
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parents[2]
BACKEND_DIR = ROOT_DIR / "backend"
for p in (str(ROOT_DIR), str(BACKEND_DIR)):
    if p not in sys.path:
        sys.path.insert(0, p)

from app import db as db_mod  # noqa: E402
from tests.test_db_split import _configure_three_tier_paths  # noqa: E402


def test_build_open_catalog_ranks_resolves_collisions_adds_aliases_and_loads_in_db(tmp_path, monkeypatch):
    from scripts.build_open_catalog import build_open_catalog  # noqa: E402

    mb_jsonl = tmp_path / "mb_artists.jsonl"
    lb_jsonl = tmp_path / "lb_popularity.jsonl"
    out_gz = tmp_path / "catalog" / "open_catalog.db.gz"

    mb_records = [
        # Famous "Genesis" (should win collision over obscure "Genesis")
        {
            "id": "mbid-genesis-famous",
            "name": "Genesis",
            "type": "Group",
            "country": "GB",
            "begin-area": {"name": "Godalming"},
            "life-span": {"begin": "1967", "end": "2022", "ended": True},
            "disambiguation": "English rock band",
            "genres": [{"name": "progressive rock", "count": 12}],
            "tags": [{"name": "classic rock", "count": 8}, {"name": "seen live", "count": 50}],
            "aliases": [],
        },
        # Obscure "Genesis" (should lose collision to famous Genesis)
        {
            "id": "mbid-genesis-obscure",
            "name": "Genesis",
            "type": "Person",
            "country": "US",
            "genres": [{"name": "trap", "count": 2}],
            "tags": [],
            "aliases": [],
        },
        # Accented + aliased artist
        {
            "id": "mbid-beyonce",
            "name": "Beyoncé",
            "type": "Person",
            "country": "US",
            "begin-area": {"name": "Houston"},
            "life-span": {"begin": "1997", "ended": False},
            "disambiguation": "US singer",
            "genres": [{"name": "r&b", "count": 20}, {"name": "pop", "count": 15}],
            "tags": [],
            "aliases": [
                {"name": "Beyonce Knowles", "ended": False},
                {"name": "Queen Bey", "ended": False},
            ],
        },
        # Low-popularity artist that should be cut off when top_n=2
        {
            "id": "mbid-tiny",
            "name": "Tiny Bedroom Act",
            "type": "Person",
            "genres": [{"name": "ambient", "count": 1}],
            "tags": [],
            "aliases": [],
        },
    ]
    mb_jsonl.write_text("\n".join(json.dumps(r) for r in mb_records), encoding="utf-8")

    lb_records = [
        {"artist_mbid": "mbid-genesis-famous", "total_user_count": 25_000, "total_listen_count": 900_000},
        {"artist_mbid": "mbid-genesis-obscure", "total_user_count": 5, "total_listen_count": 40},
        {"artist_mbid": "mbid-beyonce", "total_user_count": 100_000, "total_listen_count": 5_000_000},
        {"artist_mbid": "mbid-tiny", "total_user_count": 2, "total_listen_count": 8},
    ]
    lb_jsonl.write_text("\n".join(json.dumps(r) for r in lb_records), encoding="utf-8")

    summary = build_open_catalog(
        mb_artists_path=mb_jsonl,
        lb_popularity_path=lb_jsonl,
        output_path=out_gz,
        top_n=2,
    )

    assert out_gz.exists()
    assert summary["artist_count"] == 2

    # Verify the generated artifact loads seamlessly through db.init_db() and db.resolve_artists()
    _configure_three_tier_paths(tmp_path, monkeypatch, seed_path=out_gz)
    db_mod.init_db()

    with db_mod.db_session() as conn:
        resolved = db_mod.resolve_artists(conn, ["genesis", "beyonce", "beyonce knowles", "tiny bedroom act"])

    assert resolved["genesis"]["mbid"] == "mbid-genesis-famous"
    assert resolved["genesis"]["primary_broad_genre"] == "Experimental & Avant-Garde"
    assert resolved["genesis"]["origin"] == "Godalming, GB"
    assert resolved["genesis"]["active_years"] == "1967–2022"
    assert resolved["genesis"]["popularity"] == 88

    # Accent-folded ("beyonce") and MB alias ("beyonce knowles") both hit Beyoncé
    assert resolved["beyonce"]["mbid"] == "mbid-beyonce"
    assert resolved["beyonce"]["popularity"] == 100
    assert resolved["beyonce"]["primary_broad_genre"] == "R&B & Soul"
    assert resolved["beyonce knowles"]["mbid"] == "mbid-beyonce"

    # Cut off by top_n=2
    assert "tiny bedroom act" not in resolved
