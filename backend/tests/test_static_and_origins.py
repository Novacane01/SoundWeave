import sys
from pathlib import Path

from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app import main as main_mod  # noqa: E402
from app import spotify_auth  # noqa: E402


def test_sanitize_frontend_origin_allows_loopback_and_configured_https(monkeypatch):
    monkeypatch.delenv("SOUNDWEAVE_PUBLIC_ORIGIN", raising=False)
    assert spotify_auth._sanitize_frontend_origin("http://localhost:5173") == "http://localhost:5173"
    assert spotify_auth._sanitize_frontend_origin("http://127.0.0.1:8000") == "http://127.0.0.1:8000"
    assert spotify_auth._sanitize_frontend_origin("http://[::1]:8000") == "http://[::1]:8000"
    # Arbitrary untrusted remote origin is rejected
    assert spotify_auth._sanitize_frontend_origin("https://evil.example.com") == spotify_auth.DEFAULT_FRONTEND_ORIGIN

    # Configured public HTTPS origin is accepted
    monkeypatch.setenv("SOUNDWEAVE_PUBLIC_ORIGIN", "https://soundweave.tailnet.ts.net/")
    assert (
        spotify_auth._sanitize_frontend_origin("https://soundweave.tailnet.ts.net")
        == "https://soundweave.tailnet.ts.net"
    )
    # Other remote origins remain rejected
    assert (
        spotify_auth._sanitize_frontend_origin("https://other.tailnet.ts.net")
        == "https://soundweave.tailnet.ts.net"
    )


def test_get_redirect_uri_derives_from_public_origin_when_unset(monkeypatch):
    monkeypatch.setenv("SPOTIFY_REDIRECT_URI", "")
    monkeypatch.setenv("SOUNDWEAVE_PUBLIC_ORIGIN", '"https://soundweave.tailnet.ts.net/"')
    monkeypatch.setattr(spotify_auth, "get_raw_settings", lambda: {})
    assert spotify_auth.get_redirect_uri() == "https://soundweave.tailnet.ts.net/api/spotify/callback"

    # Bare hostname without scheme defaults to https://
    monkeypatch.setenv("SOUNDWEAVE_PUBLIC_ORIGIN", "soundweave.tailnet.ts.net")
    assert spotify_auth.get_redirect_uri() == "https://soundweave.tailnet.ts.net/api/spotify/callback"

    # When both are blank, falls back to loopback redirect URI (never empty string)
    monkeypatch.setenv("SOUNDWEAVE_PUBLIC_ORIGIN", "")
    assert spotify_auth.get_redirect_uri() == "http://127.0.0.1:8000/api/spotify/callback"


def test_spa_static_serving_and_api_404_isolation(tmp_path: Path, monkeypatch):
    dist_dir = tmp_path / "dist"
    assets_dir = dist_dir / "assets"
    assets_dir.mkdir(parents=True)
    (dist_dir / "index.html").write_text("<!doctype html><html><body>SOUNDWEAVE_SPA</body></html>", encoding="utf-8")
    (assets_dir / "app.js").write_text("console.log('ok');", encoding="utf-8")

    monkeypatch.setattr(main_mod, "FRONTEND_DIST_DIR", dist_dir)
    client = TestClient(main_mod.app)

    root_resp = client.get("/")
    assert root_resp.status_code == 200
    assert "SOUNDWEAVE_SPA" in root_resp.text

    asset_resp = client.get("/assets/app.js")
    assert asset_resp.status_code == 200
    assert "console.log('ok');" in asset_resp.text

    # Client-side SPA route falls back to index.html
    spa_resp = client.get("/time-machine")
    assert spa_resp.status_code == 200
    assert "SOUNDWEAVE_SPA" in spa_resp.text

    # Unknown /api/* route must still return 404 JSON, never index.html
    api_404 = client.get("/api/does-not-exist")
    assert api_404.status_code == 404
    assert "SOUNDWEAVE_SPA" not in api_404.text
