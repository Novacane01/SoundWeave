import base64
import hashlib
import os
import secrets
import time
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urlencode, urlparse

import httpx

from .config import get_public_origin
from .db import db_session
from .enrichment import get_raw_settings
from .token_crypto import decrypt_secret, encrypt_secret

SPOTIFY_AUTH_URL = "https://accounts.spotify.com/authorize"
SPOTIFY_TOKEN_URL = "https://accounts.spotify.com/api/token"
SPOTIFY_API_BASE = "https://api.spotify.com/v1"

# Spotify requires explicit loopback IP literals (127.0.0.1 / [::1]) rather than "localhost".
DEFAULT_REDIRECT_URI = os.environ.get(
    "SPOTIFY_REDIRECT_URI",
    "http://127.0.0.1:8000/api/spotify/callback",
)
DEFAULT_FRONTEND_ORIGIN = "http://localhost:5173"
STATE_TTL_SECONDS = 900  # 15 minutes

SPOTIFY_SCOPES: List[str] = [
    "user-read-private",
    "user-read-recently-played",
    "user-read-currently-playing",
    "user-top-read",
    "user-library-read",
]

SCOPE_DESCRIPTIONS: Dict[str, str] = {
    "user-read-private": "Read your Spotify display name, profile photo, country & plan",
    "user-read-recently-played": "Read your recently played tracks and play timestamps",
    "user-read-currently-playing": "Detect what track is currently playing on Spotify for the Home view",
    "user-top-read": "Read your top artists and tracks (4 weeks, 6 months, ~1 year)",
    "user-library-read": "Read your saved library tracks for recency & uniqueness insights",
}


class SpotifyAuthError(Exception):
    """Raised when Spotify OAuth configuration, exchange, or token refresh fails."""


def _now_epoch() -> int:
    return int(time.time())


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _generate_pkce_pair() -> Tuple[str, str]:
    """Generate RFC 7636 PKCE (code_verifier, S256 code_challenge)."""
    verifier = secrets.token_urlsafe(64)
    digest = hashlib.sha256(verifier.encode("ascii")).digest()
    challenge = base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")
    return verifier, challenge


def _sanitize_frontend_origin(origin: Optional[str]) -> str:
    """Restrict post-auth redirect target to loopback origins or the configured public origin."""
    public_origin = get_public_origin()
    fallback = public_origin or DEFAULT_FRONTEND_ORIGIN
    if not origin:
        return fallback
    try:
        parsed = urlparse(origin.strip())
    except Exception:
        return fallback
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        return fallback
    port_part = f":{parsed.port}" if parsed.port else ""
    host = f"[{parsed.hostname}]" if parsed.hostname == "::1" else parsed.hostname
    normalized = f"{parsed.scheme}://{host}{port_part}"
    if parsed.hostname in ("localhost", "127.0.0.1", "::1"):
        return normalized
    if public_origin and normalized == public_origin:
        return normalized
    return fallback


def get_client_id() -> str:
    env_id = (os.environ.get("SPOTIFY_CLIENT_ID") or "").strip()
    if env_id:
        return env_id
    settings = get_raw_settings()
    return (settings.get("spotify_client_id") or "").strip()


def get_redirect_uri() -> str:
    env_uri = (os.environ.get("SPOTIFY_REDIRECT_URI") or "").strip()
    if env_uri:
        return env_uri
    settings = get_raw_settings()
    custom = (settings.get("spotify_redirect_uri") or "").strip()
    if custom:
        return custom
    public_origin = get_public_origin()
    if public_origin:
        return f"{public_origin}/api/spotify/callback"
    return DEFAULT_REDIRECT_URI


def _extract_spotify_error(resp: httpx.Response) -> str:
    try:
        data = resp.json()
        if isinstance(data, dict):
            if "error_description" in data and data["error_description"]:
                return str(data["error_description"])
            err = data.get("error")
            if isinstance(err, dict) and err.get("message"):
                return str(err["message"])
            if isinstance(err, str):
                return err
    except Exception:
        pass
    text = (resp.text or "").strip()
    return text[:200] if text else f"HTTP {resp.status_code}"


def create_authorization_url(frontend_origin: Optional[str] = None) -> Dict[str, Any]:
    client_id = get_client_id()
    if not client_id:
        raise SpotifyAuthError(
            "Spotify Client ID is not configured yet. Save your Client ID first."
        )

    redirect_uri = get_redirect_uri()
    safe_origin = _sanitize_frontend_origin(frontend_origin)
    state = secrets.token_urlsafe(32)
    verifier, challenge = _generate_pkce_pair()
    now_ts = _now_epoch()

    with db_session() as conn:
        conn.execute(
            "DELETE FROM spotify_oauth_states WHERE created_at < ?",
            (now_ts - STATE_TTL_SECONDS,),
        )
        conn.execute(
            """
            INSERT INTO spotify_oauth_states (state, code_verifier, redirect_uri, frontend_origin, created_at)
            VALUES (?, ?, ?, ?, ?)
            """,
            (state, verifier, redirect_uri, safe_origin, now_ts),
        )

    params = {
        "response_type": "code",
        "client_id": client_id,
        "scope": " ".join(SPOTIFY_SCOPES),
        "redirect_uri": redirect_uri,
        "state": state,
        "code_challenge_method": "S256",
        "code_challenge": challenge,
        "show_dialog": "true",
    }
    return {
        "authorize_url": f"{SPOTIFY_AUTH_URL}?{urlencode(params)}",
        "state": state,
        "redirect_uri": redirect_uri,
        "scopes": SPOTIFY_SCOPES,
    }


def _fetch_spotify_profile(client: httpx.Client, access_token: str) -> Dict[str, Any]:
    resp = client.get(
        f"{SPOTIFY_API_BASE}/me",
        headers={"Authorization": f"Bearer {access_token}"},
        timeout=20.0,
    )
    if resp.status_code == 403:
        raise SpotifyAuthError(
            "Spotify rejected /v1/me (HTTP 403). If your Spotify app is in Development Mode, "
            "make sure your Spotify account email is added under User Management in the Spotify Developer Dashboard."
        )
    if resp.status_code != 200:
        raise SpotifyAuthError(f"Failed to load Spotify profile: {_extract_spotify_error(resp)}")
    return resp.json()


def handle_oauth_callback(
    code: Optional[str],
    state: Optional[str],
    error: Optional[str],
) -> Tuple[str, bool, str]:
    """Validate PKCE state, exchange code for tokens, fetch user profile, and store locally.

    Returns (frontend_origin, ok, error_message).
    """
    frontend_origin = DEFAULT_FRONTEND_ORIGIN
    now_ts = _now_epoch()

    if not state:
        return frontend_origin, False, "Missing OAuth state parameter from Spotify callback."

    with db_session() as conn:
        row = conn.execute(
            """
            SELECT state, code_verifier, redirect_uri, frontend_origin, created_at
            FROM spotify_oauth_states
            WHERE state = ?
            """,
            (state,),
        ).fetchone()
        conn.execute("DELETE FROM spotify_oauth_states WHERE state = ?", (state,))
        conn.execute(
            "DELETE FROM spotify_oauth_states WHERE created_at < ?",
            (now_ts - STATE_TTL_SECONDS,),
        )

    if not row:
        return frontend_origin, False, "OAuth state was invalid or already used. Please try connecting again."

    frontend_origin = _sanitize_frontend_origin(row["frontend_origin"])
    if now_ts - int(row["created_at"]) > STATE_TTL_SECONDS:
        return frontend_origin, False, "Spotify sign-in timed out. Please try connecting again."

    if error:
        if error == "access_denied":
            return frontend_origin, False, "Spotify authorization was cancelled."
        return frontend_origin, False, f"Spotify authorization failed: {error}"

    if not code:
        return frontend_origin, False, "Missing authorization code from Spotify."

    client_id = get_client_id()
    if not client_id:
        return frontend_origin, False, "Spotify Client ID is no longer configured."

    try:
        with httpx.Client(
            headers={"User-Agent": "SpotifyStatsStudio/1.0 (local personal analytics)"},
            timeout=20.0,
        ) as client:
            token_resp = client.post(
                SPOTIFY_TOKEN_URL,
                headers={"Content-Type": "application/x-www-form-urlencoded"},
                data={
                    "client_id": client_id,
                    "grant_type": "authorization_code",
                    "code": code,
                    "redirect_uri": row["redirect_uri"],
                    "code_verifier": row["code_verifier"],
                },
            )
            if token_resp.status_code != 200:
                return (
                    frontend_origin,
                    False,
                    f"Token exchange failed: {_extract_spotify_error(token_resp)}",
                )

            token_data = token_resp.json()
            access_token = token_data.get("access_token")
            if not access_token:
                return frontend_origin, False, "Spotify did not return an access token."

            refresh_token = token_data.get("refresh_token")
            token_type = token_data.get("token_type") or "Bearer"
            scope = token_data.get("scope") or " ".join(SPOTIFY_SCOPES)
            expires_in = int(token_data.get("expires_in") or 3600)
            expires_at = _now_epoch() + expires_in

            profile = _fetch_spotify_profile(client, access_token)

        spotify_user_id = str(profile.get("id") or "").strip()
        if not spotify_user_id:
            return frontend_origin, False, "Spotify profile response was missing a user ID."

        images = profile.get("images") or []
        avatar_url = images[0].get("url") if images else None
        display_name = profile.get("display_name") or spotify_user_id
        country = profile.get("country")
        product = profile.get("product")
        profile_url = (profile.get("external_urls") or {}).get("spotify")
        now_iso = _now_iso()

        with db_session() as conn:
            conn.execute("UPDATE spotify_accounts SET is_active = 0")
            conn.execute(
                """
                INSERT INTO spotify_accounts (
                    spotify_user_id, display_name, avatar_url, country, product, profile_url,
                    access_token, refresh_token, token_type, scope, expires_at,
                    connected_at, updated_at, is_active
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
                ON CONFLICT(spotify_user_id) DO UPDATE SET
                    display_name = excluded.display_name,
                    avatar_url = excluded.avatar_url,
                    country = excluded.country,
                    product = excluded.product,
                    profile_url = excluded.profile_url,
                    access_token = excluded.access_token,
                    refresh_token = COALESCE(excluded.refresh_token, spotify_accounts.refresh_token),
                    token_type = excluded.token_type,
                    scope = excluded.scope,
                    expires_at = excluded.expires_at,
                    updated_at = excluded.updated_at,
                    is_active = 1
                """,
                (
                    spotify_user_id,
                    display_name,
                    avatar_url,
                    country,
                    product,
                    profile_url,
                    encrypt_secret(access_token),
                    encrypt_secret(refresh_token),
                    token_type,
                    scope,
                    expires_at,
                    now_iso,
                    now_iso,
                ),
            )
        return frontend_origin, True, ""
    except SpotifyAuthError as exc:
        return frontend_origin, False, str(exc)
    except Exception as exc:
        return frontend_origin, False, f"Unexpected error during Spotify sign-in: {exc}"


def _get_active_account_row() -> Optional[Dict[str, Any]]:
    with db_session() as conn:
        row = conn.execute(
            """
            SELECT *
            FROM spotify_accounts
            ORDER BY is_active DESC, updated_at DESC
            LIMIT 1
            """
        ).fetchone()
        if not row:
            return None
        data = dict(row)
        try:
            data["access_token"] = decrypt_secret(data.get("access_token"))
            data["refresh_token"] = decrypt_secret(data.get("refresh_token"))
        except ValueError as exc:
            raise SpotifyAuthError(str(exc)) from exc
        return data


def refresh_access_token(verify_profile: bool = False) -> Dict[str, Any]:
    account = _get_active_account_row()
    if not account:
        raise SpotifyAuthError("No Spotify account is currently connected.")

    refresh_token = account.get("refresh_token")
    if not refresh_token:
        raise SpotifyAuthError("No refresh token is stored. Please reconnect your Spotify account.")

    client_id = get_client_id()
    if not client_id:
        raise SpotifyAuthError("Spotify Client ID is not configured.")

    with httpx.Client(
        headers={"User-Agent": "SpotifyStatsStudio/1.0 (local personal analytics)"},
        timeout=20.0,
    ) as client:
        resp = client.post(
            SPOTIFY_TOKEN_URL,
            headers={"Content-Type": "application/x-www-form-urlencoded"},
            data={
                "grant_type": "refresh_token",
                "refresh_token": refresh_token,
                "client_id": client_id,
            },
        )
        if resp.status_code != 200:
            raise SpotifyAuthError(
                f"Failed to refresh Spotify token: {_extract_spotify_error(resp)}"
            )

        data = resp.json()
        new_access_token = data.get("access_token")
        if not new_access_token:
            raise SpotifyAuthError("Spotify token refresh returned no access token.")

        new_refresh_token = data.get("refresh_token") or refresh_token
        new_scope = data.get("scope") or account.get("scope") or ""
        expires_in = int(data.get("expires_in") or 3600)
        expires_at = _now_epoch() + expires_in
        now_iso = _now_iso()

        display_name = account.get("display_name")
        avatar_url = account.get("avatar_url")
        country = account.get("country")
        product = account.get("product")
        profile_url = account.get("profile_url")

        if verify_profile:
            profile = _fetch_spotify_profile(client, new_access_token)
            images = profile.get("images") or []
            avatar_url = images[0].get("url") if images else avatar_url
            display_name = profile.get("display_name") or display_name
            country = profile.get("country") or country
            product = profile.get("product") or product
            profile_url = (profile.get("external_urls") or {}).get("spotify") or profile_url

    with db_session() as conn:
        conn.execute(
            """
            UPDATE spotify_accounts
            SET access_token = ?,
                refresh_token = ?,
                scope = ?,
                expires_at = ?,
                display_name = ?,
                avatar_url = ?,
                country = ?,
                product = ?,
                profile_url = ?,
                updated_at = ?
            WHERE spotify_user_id = ?
            """,
            (
                encrypt_secret(new_access_token),
                encrypt_secret(new_refresh_token),
                new_scope,
                expires_at,
                display_name,
                avatar_url,
                country,
                product,
                profile_url,
                now_iso,
                account["spotify_user_id"],
            ),
        )

    return get_connection_status(verify=False)


def get_valid_access_token() -> str:
    """Return a valid bearer token for the active Spotify account, refreshing automatically if needed."""
    account = _get_active_account_row()
    if not account:
        raise SpotifyAuthError("No Spotify account is connected.")

    if int(account.get("expires_at") or 0) <= _now_epoch() + 60:
        refresh_access_token(verify_profile=False)
        account = _get_active_account_row()
        if not account:
            raise SpotifyAuthError("Spotify account disconnected during token refresh.")

    return str(account["access_token"])


def get_connection_status(verify: bool = False) -> Dict[str, Any]:
    client_id = get_client_id()
    redirect_uri = get_redirect_uri()
    account = _get_active_account_row()
    verify_error: Optional[str] = None

    if verify and account:
        try:
            token = get_valid_access_token()
            with httpx.Client(
                headers={"User-Agent": "SpotifyStatsStudio/1.0 (local personal analytics)"},
                timeout=20.0,
            ) as client:
                profile = _fetch_spotify_profile(client, token)
            images = profile.get("images") or []
            avatar_url = images[0].get("url") if images else account.get("avatar_url")
            with db_session() as conn:
                conn.execute(
                    """
                    UPDATE spotify_accounts
                    SET display_name = ?,
                        avatar_url = ?,
                        country = ?,
                        product = ?,
                        profile_url = ?,
                        updated_at = ?
                    WHERE spotify_user_id = ?
                    """,
                    (
                        profile.get("display_name") or account.get("display_name"),
                        avatar_url,
                        profile.get("country") or account.get("country"),
                        profile.get("product") or account.get("product"),
                        (profile.get("external_urls") or {}).get("spotify") or account.get("profile_url"),
                        _now_iso(),
                        account["spotify_user_id"],
                    ),
                )
            account = _get_active_account_row()
        except Exception as exc:
            verify_error = str(exc)

    public_account: Optional[Dict[str, Any]] = None
    if account:
        granted_scopes = [s for s in (account.get("scope") or "").split() if s]
        expires_at = int(account.get("expires_at") or 0)
        expires_in_seconds = max(0, expires_at - _now_epoch())
        public_account = {
            "spotify_user_id": account["spotify_user_id"],
            "display_name": account.get("display_name") or account["spotify_user_id"],
            "avatar_url": account.get("avatar_url"),
            "country": account.get("country"),
            "product": account.get("product"),
            "profile_url": account.get("profile_url"),
            "scopes": granted_scopes,
            "connected_at": account.get("connected_at"),
            "updated_at": account.get("updated_at"),
            "expires_at": expires_at,
            "expires_in_seconds": expires_in_seconds,
            "has_refresh_token": bool(account.get("refresh_token")),
            "token_valid": expires_in_seconds > 0 and verify_error is None,
        }

    return {
        "client_id_configured": bool(client_id),
        "managed_by_server": bool((os.environ.get("SPOTIFY_CLIENT_ID") or "").strip()),
        "redirect_uri": redirect_uri,
        "required_scopes": [
            {"scope": s, "description": SCOPE_DESCRIPTIONS.get(s, s)}
            for s in SPOTIFY_SCOPES
        ],
        "connected": public_account is not None,
        "account": public_account,
        "verify_error": verify_error,
    }


def disconnect_account() -> Dict[str, Any]:
    with db_session() as conn:
        conn.execute("DELETE FROM spotify_accounts")
        conn.execute("DELETE FROM spotify_oauth_states")
        conn.execute("DELETE FROM spotify_live_cache")
    return get_connection_status(verify=False)
