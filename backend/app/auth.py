import base64
import hashlib
import hmac
import json
import os
import secrets
import time
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from . import config
from .listener_context import sanitize_username

SESSION_COOKIE_NAME = "sw_session"
SESSION_TTL_SECONDS = 14 * 24 * 3600  # 14 days
SCRYPT_N = 2**14
SCRYPT_R = 8
SCRYPT_P = 1


def is_hosted_mode() -> bool:
    raw = (os.environ.get("SOUNDWEAVE_HOSTED_MODE") or "").strip().lower()
    return raw in ("1", "true", "yes", "on")


def _get_session_secret() -> bytes:
    secret = (os.environ.get("SOUNDWEAVE_SECRET_KEY") or "").strip()
    if len(secret) < 16:
        raise RuntimeError(
            "SOUNDWEAVE_SECRET_KEY must be set to at least 16 characters when Hosted Mode is enabled."
        )
    return hashlib.sha256(f"soundweave-session-v1:{secret}".encode("utf-8")).digest()


def _hash_password(password: str) -> str:
    if not password or len(password) < 6:
        raise ValueError("Passphrase must be at least 6 characters.")
    salt = secrets.token_bytes(16)
    dk = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt,
        n=SCRYPT_N,
        r=SCRYPT_R,
        p=SCRYPT_P,
        dklen=32,
    )
    return f"scrypt${SCRYPT_N}${SCRYPT_R}${SCRYPT_P}${salt.hex()}${dk.hex()}"


def _verify_password(password: str, stored_hash: str) -> bool:
    try:
        scheme, n_s, r_s, p_s, salt_hex, dk_hex = stored_hash.split("$")
        if scheme != "scrypt":
            return False
        salt = bytes.fromhex(salt_hex)
        expected = bytes.fromhex(dk_hex)
        actual = hashlib.scrypt(
            password.encode("utf-8"),
            salt=salt,
            n=int(n_s),
            r=int(r_s),
            p=int(p_s),
            dklen=len(expected),
        )
        return hmac.compare_digest(actual, expected)
    except Exception:
        return False


def _load_users_file() -> Dict[str, Dict[str, Any]]:
    path = config.USERS_CONFIG_PATH
    if not path.exists():
        return {}
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
        users = raw.get("users") if isinstance(raw, dict) else {}
        return users if isinstance(users, dict) else {}
    except Exception:
        return {}


def _save_users_file(users: Dict[str, Dict[str, Any]]) -> None:
    path = config.USERS_CONFIG_PATH
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps({"users": users}, indent=2, sort_keys=True), encoding="utf-8")
    os.replace(tmp, path)


def upsert_user(
    username: str,
    password: str,
    *,
    display_name: Optional[str] = None,
    is_admin: bool = False,
) -> Dict[str, Any]:
    norm = sanitize_username(username)
    users = _load_users_file()
    now_iso = datetime.now(timezone.utc).isoformat()
    existing = users.get(norm) or {}
    record = {
        "username": norm,
        "display_name": (display_name or existing.get("display_name") or norm).strip(),
        "is_admin": bool(is_admin),
        "password_hash": _hash_password(password),
        "created_at": existing.get("created_at") or now_iso,
        "updated_at": now_iso,
    }
    users[norm] = record
    _save_users_file(users)
    return public_user_dict(record)


def remove_user(username: str) -> bool:
    norm = sanitize_username(username)
    users = _load_users_file()
    if norm not in users:
        return False
    del users[norm]
    _save_users_file(users)
    return True


def list_users() -> List[Dict[str, Any]]:
    users = _load_users_file()
    return [public_user_dict(users[k]) for k in sorted(users.keys())]


def get_user(username: str) -> Optional[Dict[str, Any]]:
    try:
        norm = sanitize_username(username)
    except ValueError:
        return None
    users = _load_users_file()
    rec = users.get(norm)
    return dict(rec) if isinstance(rec, dict) else None


def public_user_dict(record: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "username": record["username"],
        "display_name": record.get("display_name") or record["username"],
        "is_admin": bool(record.get("is_admin", False)),
    }


def authenticate_user(username: str, password: str) -> Optional[Dict[str, Any]]:
    rec = get_user(username)
    if not rec:
        return None
    if not _verify_password(password, str(rec.get("password_hash") or "")):
        return None
    return public_user_dict(rec)


def _password_version(record: Dict[str, Any]) -> str:
    pw_hash = str(record.get("password_hash") or "")
    return hashlib.sha256(pw_hash.encode("utf-8")).hexdigest()[:16]


def create_session_token(username: str) -> str:
    norm = sanitize_username(username)
    rec = get_user(norm)
    if not rec:
        raise ValueError(f"Unknown user: {norm}")
    payload = {
        "u": norm,
        "pv": _password_version(rec),
        "exp": int(time.time()) + SESSION_TTL_SECONDS,
    }
    payload_bytes = json.dumps(payload, separators=(",", ":")).encode("utf-8")
    payload_b64 = base64.urlsafe_b64encode(payload_bytes).rstrip(b"=").decode("ascii")
    sig = hmac.new(_get_session_secret(), payload_b64.encode("ascii"), hashlib.sha256).digest()
    sig_b64 = base64.urlsafe_b64encode(sig).rstrip(b"=").decode("ascii")
    return f"{payload_b64}.{sig_b64}"


def verify_session_token(token: Optional[str]) -> Optional[Dict[str, Any]]:
    if not token or "." not in token:
        return None
    try:
        payload_b64, sig_b64 = token.split(".", 1)
        expected_sig = hmac.new(
            _get_session_secret(), payload_b64.encode("ascii"), hashlib.sha256
        ).digest()
        expected_b64 = base64.urlsafe_b64encode(expected_sig).rstrip(b"=").decode("ascii")
        if not hmac.compare_digest(sig_b64, expected_b64):
            return None
        padded = payload_b64 + "=" * (-len(payload_b64) % 4)
        payload = json.loads(base64.urlsafe_b64decode(padded.encode("ascii")).decode("utf-8"))
        if int(payload.get("exp") or 0) < int(time.time()):
            return None
        rec = get_user(str(payload.get("u") or ""))
        if not rec:
            return None
        if not hmac.compare_digest(str(payload.get("pv") or ""), _password_version(rec)):
            return None
        return public_user_dict(rec)
    except Exception:
        return None
