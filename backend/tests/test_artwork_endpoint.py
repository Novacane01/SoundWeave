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


def test_deezer_quota_error_is_not_negative_cached_and_sends_no_store(tmp_path, monkeypatch):
    _configure_three_tier_paths(tmp_path, monkeypatch)
    db_mod.init_db()
    artwork_mod.clear_artwork_cache()

    attempt = 0

    def fake_handler(request: httpx.Request) -> httpx.Response:
        nonlocal attempt
        if "api.deezer.com/search/artist" in str(request.url):
            attempt += 1
            if attempt == 1:
                return httpx.Response(
                    200,
                    json={"error": {"type": "Exception", "message": "Quota limit exceeded", "code": 4}},
                )
            return httpx.Response(
                200,
                json={
                    "data": [
                        {
                            "name": "Dance Gavin Dance",
                            "nb_fan": 500_000,
                            "picture_medium": "https://cdn-images.dzcdn.net/images/artist/dgd123/250x250.jpg",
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
    r1 = client.get("/api/artwork/image?type=artist&name=Dance+Gavin+Dance", follow_redirects=False)
    assert r1.status_code == 404
    assert "no-store" in (r1.headers.get("cache-control") or "")

    # Immediate retry MUST hit Deezer again (not negative-cached) and succeed
    r2 = client.get("/api/artwork/image?type=artist&name=Dance+Gavin+Dance", follow_redirects=False)
    assert r2.status_code == 302
    assert r2.headers["location"] == "https://cdn-images.dzcdn.net/images/artist/dgd123/250x250.jpg"
    assert attempt == 2

    # Deezer URL must NEVER be persisted to SQLite (ADR-0003)
    with db_mod.db_session() as conn:
        assert conn.execute("SELECT COUNT(*) FROM rtcache.open_artwork_cache").fetchone()[0] == 0


def test_deezer_silhouette_rejected_falls_back_to_mediawiki_search_and_persists_open_artwork(tmp_path, monkeypatch):
    _configure_three_tier_paths(tmp_path, monkeypatch)
    db_mod.init_db()
    artwork_mod.clear_artwork_cache()

    calls = 0

    def fake_handler(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        url = str(request.url)
        if "api.deezer.com/search/artist" in url:
            return httpx.Response(
                200,
                json={
                    "data": [
                        {
                            "name": "Metric",
                            "nb_fan": 300_000,
                            # Deezer blank placeholder silhouette (empty MD5 hash)
                            "picture_medium": "https://cdn-images.dzcdn.net/images/artist/d41d8cd98f00b204e9800998ecf8427e/250x250.jpg",
                        }
                    ]
                },
            )
        if "en.wikipedia.org/api/rest_v1/page/summary/Metric" in url and "band" not in url:
            return httpx.Response(200, json={"type": "disambiguation", "title": "Metric"})
        if "en.wikipedia.org/w/api.php" in url:
            return httpx.Response(
                200,
                json={"query": {"search": [{"title": "Metric (band)"}]}},
            )
        if "en.wikipedia.org/api/rest_v1/page/summary/Metric_%28band%29" in url or "Metric_(band)" in url:
            return httpx.Response(
                200,
                json={
                    "type": "standard",
                    "title": "Metric (band)",
                    "thumbnail": {"source": "https://upload.wikimedia.org/wikipedia/commons/metric_band.jpg"},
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
    r1 = client.get("/api/artwork/image?type=artist&name=Metric", follow_redirects=False)
    assert r1.status_code == 302
    assert r1.headers["location"] == "https://upload.wikimedia.org/wikipedia/commons/metric_band.jpg"

    # Clearing in-memory cache should still serve the open-licensed Wikimedia URL from Runtime Cache!
    calls_before = calls
    artwork_mod.clear_artwork_cache()
    r2 = client.get("/api/artwork/image?type=artist&name=Metric", follow_redirects=False)
    assert r2.status_code == 302
    assert r2.headers["location"] == "https://upload.wikimedia.org/wikipedia/commons/metric_band.jpg"
    assert calls == calls_before


def test_concurrent_artwork_requests_single_flight_deduplicate(tmp_path, monkeypatch):
    import threading

    _configure_three_tier_paths(tmp_path, monkeypatch)
    db_mod.init_db()
    artwork_mod.clear_artwork_cache()

    calls = 0
    calls_lock = threading.Lock()
    gate = threading.Event()

    def fake_handler(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        with calls_lock:
            calls += 1
        gate.wait(timeout=1.0)
        return httpx.Response(
            200,
            json={
                "data": [
                    {
                        "name": "Deftones",
                        "nb_fan": 900_000,
                        "picture_medium": "https://cdn-images.dzcdn.net/images/artist/deftones/250x250.jpg",
                    }
                ]
            },
        )

    transport = httpx.MockTransport(fake_handler)
    real_client_cls = httpx.Client
    monkeypatch.setattr(
        artwork_mod.httpx,
        "Client",
        lambda *a, **kw: real_client_cls(*a, **{**kw, "transport": transport}),
    )

    results = []

    def worker():
        results.append(artwork_mod.resolve_artwork_url("artist", "Deftones"))

    threads = [threading.Thread(target=worker) for _ in range(5)]
    for t in threads:
        t.start()
    import time
    time.sleep(0.08)
    gate.set()
    for t in threads:
        t.join(timeout=3.0)

    assert len(results) == 5
    assert all(r == "https://cdn-images.dzcdn.net/images/artist/deftones/250x250.jpg" for r in results)
    assert calls == 1
