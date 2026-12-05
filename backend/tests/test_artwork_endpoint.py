import sys
from pathlib import Path

import httpx
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app import artwork as artwork_mod  # noqa: E402
from app import db as db_mod  # noqa: E402
from app.main import app  # noqa: E402
from tests.test_db_split import _configure_three_tier_paths  # noqa: E402


def test_artwork_endpoint_redirects_caches_in_memory_and_writes_nothing_to_sqlite(tmp_path, monkeypatch):
    _configure_three_tier_paths(tmp_path, monkeypatch)
    db_mod.init_db()
    artwork_mod.clear_artwork_cache()

    calls = 0

    def fake_handler(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        if "api.deezer.com/search/artist" in str(request.url):
            return httpx.Response(
                200,
                json={
                    "data": [
                        {
                            "name": "Radiohead",
                            "nb_fan": 5_000_000,
                            "picture_medium": "https://cdn-images.dzcdn.net/images/artist/radiohead/250x250.jpg",
                        }
                    ]
                },
            )
        return httpx.Response(404)

    transport = httpx.MockTransport(fake_handler)
    real_client_cls = httpx.Client
    monkeypatch.setattr(
        artwork_mod.httpx,
        "Client",
        lambda *a, **kw: real_client_cls(*a, **{**kw, "transport": transport}),
    )

    client = TestClient(app)
    r1 = client.get("/api/artwork/image?type=artist&name=Radiohead", follow_redirects=False)
    assert r1.status_code == 302
    assert r1.headers["location"] == "https://cdn-images.dzcdn.net/images/artist/radiohead/250x250.jpg"
    assert calls == 1

    # Second request MUST hit in-memory TTL cache without any external HTTP call
    r2 = client.get("/api/artwork/image?type=artist&name=Radiohead", follow_redirects=False)
    assert r2.status_code == 302
    assert r2.headers["location"] == "https://cdn-images.dzcdn.net/images/artist/radiohead/250x250.jpg"
    assert calls == 1

    # Verify ZERO proprietary artwork URLs persisted into SQLite
    with db_mod.db_session() as conn:
        assert conn.execute("SELECT COUNT(*) FROM rtcache.rt_artist_metadata").fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM rtcache.track_metadata").fetchone()[0] == 0


def test_artwork_endpoint_returns_404_when_unavailable_or_offline(tmp_path, monkeypatch):
    _configure_three_tier_paths(tmp_path, monkeypatch)
    db_mod.init_db()
    artwork_mod.clear_artwork_cache()

    def offline_handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("offline")

    transport = httpx.MockTransport(offline_handler)
    real_client_cls = httpx.Client
    monkeypatch.setattr(
        artwork_mod.httpx,
        "Client",
        lambda *a, **kw: real_client_cls(*a, **{**kw, "transport": transport}),
    )

    client = TestClient(app)
    resp = client.get("/api/artwork/image?type=track&name=Ghost+Song&artist=Nobody", follow_redirects=False)
    assert resp.status_code == 404
