import json
import sqlite3
import sys
from pathlib import Path

from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app import config as config_mod  # noqa: E402
from app import db as db_mod  # noqa: E402
from app import main as main_mod  # noqa: E402
from app import spotify_auth  # noqa: E402
from app import auth as auth_mod  # noqa: E402
from app import token_crypto  # noqa: E402


def _setup_hosted_env(tmp_path: Path, monkeypatch, *, hosted: bool = True):
    data_dir = tmp_path / "data"
    data_dir.mkdir(parents=True, exist_ok=True)
    monkeypatch.setattr(config_mod, "DATA_DIR", data_dir)
    monkeypatch.setattr(config_mod, "PERSONAL_DB_PATH", data_dir / "personal.db")
    monkeypatch.setattr(config_mod, "DB_PATH", data_dir / "personal.db")
    monkeypatch.setattr(config_mod, "RUNTIME_CACHE_DB_PATH", data_dir / "runtime_cache.db")
    monkeypatch.setattr(config_mod, "OPEN_CATALOG_DB_PATH", data_dir / "open_catalog.db")
    monkeypatch.setattr(config_mod, "OPEN_CATALOG_SEED_PATH", data_dir / "_no_seed.db.gz")
    monkeypatch.setattr(config_mod, "LEGACY_DB_PATH", data_dir / "_no_legacy.db")
    monkeypatch.setattr(config_mod, "GENRE_OVERRIDES_PATH", data_dir / "genre_overrides.json")
    monkeypatch.setattr(config_mod, "USERS_DIR", data_dir / "users")
    monkeypatch.setattr(config_mod, "USERS_CONFIG_PATH", data_dir / "users.json")

    monkeypatch.setattr(db_mod, "PERSONAL_DB_PATH", data_dir / "personal.db")
    monkeypatch.setattr(db_mod, "DB_PATH", data_dir / "personal.db")
    monkeypatch.setattr(db_mod, "RUNTIME_CACHE_DB_PATH", data_dir / "runtime_cache.db")
    monkeypatch.setattr(db_mod, "OPEN_CATALOG_DB_PATH", data_dir / "open_catalog.db")
    monkeypatch.setattr(db_mod, "OPEN_CATALOG_SEED_PATH", data_dir / "_no_seed.db.gz")
    monkeypatch.setattr(db_mod, "LEGACY_DB_PATH", data_dir / "_no_legacy.db")

    if hosted:
        monkeypatch.setenv("SOUNDWEAVE_HOSTED_MODE", "true")
        monkeypatch.setenv("SOUNDWEAVE_SECRET_KEY", "test-hosted-secret-key-at-least-32-bytes-long")
        monkeypatch.setenv("SOUNDWEAVE_PUBLIC_ORIGIN", "https://soundweave.tailnet.ts.net")
    else:
        monkeypatch.delenv("SOUNDWEAVE_HOSTED_MODE", raising=False)
        monkeypatch.delenv("SOUNDWEAVE_SECRET_KEY", raising=False)
        monkeypatch.delenv("SOUNDWEAVE_PUBLIC_ORIGIN", raising=False)

    db_mod.init_db()
    return data_dir


def _sample_export_bytes(artist: str, track: str) -> bytes:
    rows = [
        {
            "ts": "2025-05-01T14:00:00Z",
            "ms_played": 210000,
            "master_metadata_track_name": track,
            "master_metadata_album_artist_name": artist,
            "master_metadata_album_album_name": f"{track} LP",
            "spotify_track_uri": f"spotify:track:{artist[:4]}1234567890",
            "reason_start": "clickrow",
            "reason_end": "trackdone",
            "shuffle": False,
            "skipped": False,
        }
    ]
    return json.dumps(rows).encode("utf-8")


def test_solo_mode_stays_zero_login(tmp_path: Path, monkeypatch):
    _setup_hosted_env(tmp_path, monkeypatch, hosted=False)
    client = TestClient(main_mod.app)

    auth_resp = client.get("/api/auth/status")
    assert auth_resp.status_code == 200
    body = auth_resp.json()
    assert body["hosted_mode"] is False
    assert body["authenticated"] is True

    ds_resp = client.get("/api/datasets")
    assert ds_resp.status_code == 200


def test_hosted_mode_auth_gate_login_logout_and_strict_user_isolation(tmp_path: Path, monkeypatch):
    data_dir = _setup_hosted_env(tmp_path, monkeypatch, hosted=True)
    auth_mod.upsert_user("alice", "alice-pass-123", display_name="Alice", is_admin=True)
    auth_mod.upsert_user("bob", "bob-pass-456", display_name="Bob", is_admin=False)

    anon = TestClient(main_mod.app)
    assert anon.get("/api/datasets").status_code == 401
    status_anon = anon.get("/api/auth/status").json()
    assert status_anon["hosted_mode"] is True
    assert status_anon["authenticated"] is False

    # Wrong password rejected
    assert anon.post("/api/auth/login", json={"username": "alice", "password": "wrong"}).status_code == 401

    # Alice signs in and imports a dataset, saves a recommendation, and sets a genre override
    alice = TestClient(main_mod.app)
    login_a = alice.post("/api/auth/login", json={"username": "alice", "password": "alice-pass-123"})
    assert login_a.status_code == 200
    assert login_a.json()["user"]["username"] == "alice"
    assert login_a.json()["user"]["is_admin"] is True

    up_a = alice.post(
        "/api/datasets/upload",
        data={"name": "Alice Export"},
        files={"files": ("alice.json", _sample_export_bytes("Radiohead", "Reckoner"), "application/json")},
    )
    assert up_a.status_code == 200

    fb_a = alice.post(
        "/api/recommendations/feedback",
        json={
            "item_key": "track:alice-pick",
            "entity_type": "track",
            "action": "saved",
            "title": "Nude",
            "subtitle": "Radiohead",
        },
    )
    assert fb_a.status_code == 200

    tax_a = alice.put(
        "/api/genres/taxonomy",
        json={"tag_to_broad": {}, "artist_overrides": {"radiohead": ["Electronic"]}, "ignored_tags": []},
    )
    assert tax_a.status_code == 200

    # Bob signs in and sees ZERO of Alice's data
    bob = TestClient(main_mod.app)
    login_b = bob.post("/api/auth/login", json={"username": "bob", "password": "bob-pass-456"})
    assert login_b.status_code == 200
    assert login_b.json()["user"]["is_admin"] is False

    assert bob.get("/api/datasets").json()["datasets"] == []
    assert bob.get("/api/recommendations/saved").json()["items"] == []
    assert bob.get("/api/genres/taxonomy").json()["overrides"]["artist_overrides"] == {}

    # Bob uploads his own dataset; both remain strictly isolated
    up_b = bob.post(
        "/api/datasets/upload",
        data={"name": "Bob Export"},
        files={"files": ("bob.json", _sample_export_bytes("Daft Punk", "Digital Love"), "application/json")},
    )
    assert up_b.status_code == 200

    alice_names = [d["name"] for d in alice.get("/api/datasets").json()["datasets"]]
    bob_names = [d["name"] for d in bob.get("/api/datasets").json()["datasets"]]
    assert alice_names == ["Alice Export"]
    assert bob_names == ["Bob Export"]

    assert (data_dir / "users" / "alice" / "personal.db").exists()
    assert (data_dir / "users" / "bob" / "personal.db").exists()

    # Logout invalidates session
    assert bob.post("/api/auth/logout").status_code == 200
    assert bob.get("/api/datasets").status_code == 401


def test_hosted_mode_hides_server_managed_keys_from_non_admin(tmp_path: Path, monkeypatch):
    _setup_hosted_env(tmp_path, monkeypatch, hosted=True)
    monkeypatch.setenv("SPOTIFY_CLIENT_ID", "srv-spotify-client-id-9999")
    monkeypatch.setenv("LASTFM_API_KEY", "srv-lastfm-api-key-8888")
    auth_mod.upsert_user("alice", "alice-pass-123", display_name="Alice", is_admin=True)
    auth_mod.upsert_user("bob", "bob-pass-456", display_name="Bob", is_admin=False)

    bob = TestClient(main_mod.app)
    assert bob.post("/api/auth/login", json={"username": "bob", "password": "bob-pass-456"}).status_code == 200

    sp_status = bob.get("/api/spotify/status").json()
    assert sp_status["client_id_configured"] is True
    assert sp_status["managed_by_server"] is True

    bob_settings = bob.get("/api/settings").json()["settings"]
    assert bob_settings["spotify_client_id"]["configured"] is True
    assert bob_settings["spotify_client_id"]["managed_by_server"] is True
    assert bob_settings["spotify_client_id"]["preview"] == ""

    # Non-admin cannot overwrite settings in Hosted Mode
    assert bob.put("/api/settings", json={"spotify_client_id": "hijack"}).status_code == 403

    # Admin can still update settings
    alice = TestClient(main_mod.app)
    assert alice.post("/api/auth/login", json={"username": "alice", "password": "alice-pass-123"}).status_code == 200
    assert alice.put("/api/settings", json={"lastfm_api_key": "admin-override"}).status_code == 200


def test_spotify_tokens_encrypted_at_rest_and_cross_user_callback_rejected(tmp_path: Path, monkeypatch):
    data_dir = _setup_hosted_env(tmp_path, monkeypatch, hosted=True)
    monkeypatch.setenv("SPOTIFY_CLIENT_ID", "srv-spotify-client-id-9999")
    auth_mod.upsert_user("alice", "alice-pass-123", display_name="Alice", is_admin=True)
    auth_mod.upsert_user("bob", "bob-pass-456", display_name="Bob", is_admin=False)

    # Encrypt / decrypt round-trip + plaintext fallback
    ciphertext = token_crypto.encrypt_secret("plain-access-token-abc")
    assert ciphertext.startswith("enc:v1:")
    assert "plain-access-token-abc" not in ciphertext
    assert token_crypto.decrypt_secret(ciphertext) == "plain-access-token-abc"
    assert token_crypto.decrypt_secret("legacy-plaintext-token") == "legacy-plaintext-token"

    # Alice starts OAuth; state is stored in Alice's Personal Store only
    alice = TestClient(main_mod.app)
    assert alice.post("/api/auth/login", json={"username": "alice", "password": "alice-pass-123"}).status_code == 200
    start_resp = alice.post(
        "/api/spotify/auth/start",
        json={"frontend_origin": "https://soundweave.tailnet.ts.net"},
    )
    assert start_resp.status_code == 200
    alice_state = start_resp.json()["state"]

    # Bob cannot redeem Alice's state
    bob = TestClient(main_mod.app)
    assert bob.post("/api/auth/login", json={"username": "bob", "password": "bob-pass-456"}).status_code == 200
    cb_bob = bob.get(
        f"/api/spotify/callback?state={alice_state}&code=fake-code",
        follow_redirects=False,
    )
    assert cb_bob.status_code == 302
    assert cb_bob.headers["location"].startswith("https://soundweave.tailnet.ts.net/?")
    assert "spotify_auth=error" in cb_bob.headers["location"]

    # Verify stored tokens in Alice's SQLite DB are encrypted at rest
    from app.listener_context import listener_scope_context

    with listener_scope_context("alice"):
        with db_mod.db_session() as conn:
            conn.execute(
                """
                INSERT INTO spotify_accounts (
                    spotify_user_id, display_name, access_token, refresh_token,
                    token_type, scope, expires_at, connected_at, updated_at, is_active
                ) VALUES (?, ?, ?, ?, 'Bearer', 'user-top-read', ?, '2026-01-01', '2026-01-01', 1)
                """,
                (
                    "sp_alice",
                    "Alice",
                    token_crypto.encrypt_secret("secret-access-xyz"),
                    token_crypto.encrypt_secret("secret-refresh-xyz"),
                    spotify_auth._now_epoch() + 3600,
                ),
            )
        assert spotify_auth.get_valid_access_token() == "secret-access-xyz"

    raw_conn = sqlite3.connect(str(data_dir / "users" / "alice" / "personal.db"))
    try:
        row = raw_conn.execute("SELECT access_token, refresh_token FROM spotify_accounts").fetchone()
        assert row is not None
        assert row[0].startswith("enc:v1:")
        assert row[1].startswith("enc:v1:")
        assert "secret-access-xyz" not in row[0]
        assert "secret-refresh-xyz" not in row[1]
    finally:
        raw_conn.close()


def test_passphrase_change_revokes_existing_session_and_enrichment_is_scoped(tmp_path: Path, monkeypatch):
    _setup_hosted_env(tmp_path, monkeypatch, hosted=True)
    auth_mod.upsert_user("alice", "alice-pass-123", display_name="Alice", is_admin=True)
    auth_mod.upsert_user("bob", "bob-pass-456", display_name="Bob", is_admin=False)

    alice = TestClient(main_mod.app)
    bob = TestClient(main_mod.app)
    assert alice.post("/api/auth/login", json={"username": "alice", "password": "alice-pass-123"}).status_code == 200
    assert bob.post("/api/auth/login", json={"username": "bob", "password": "bob-pass-456"}).status_code == 200

    # Enrichment state in Alice's scope must never leak to Bob
    from app.enrichment import enrichment_manager
    from app.listener_context import listener_scope_context

    with listener_scope_context("alice"):
        enrichment_manager._update(message="Enriching Alice Private Artist", dataset_id=99)

    assert "Alice Private Artist" in alice.get("/api/enrichment/status").json()["message"]
    bob_enrich = bob.get("/api/enrichment/status").json()
    assert "Alice Private Artist" not in bob_enrich["message"]
    assert bob_enrich["dataset_id"] is None

    # Rotating Alice's passphrase immediately invalidates Alice's existing session cookie
    auth_mod.upsert_user("alice", "alice-new-pass-789", display_name="Alice", is_admin=True)
    assert alice.get("/api/datasets").status_code == 401
    assert alice.post("/api/auth/login", json={"username": "alice", "password": "alice-new-pass-789"}).status_code == 200
    assert alice.get("/api/datasets").status_code == 200
