import base64
import hashlib
import os
from typing import Optional

from cryptography.fernet import Fernet, InvalidToken

ENC_PREFIX = "enc:v1:"


def _derive_fernet() -> Optional[Fernet]:
    secret = (os.environ.get("SOUNDWEAVE_SECRET_KEY") or "").strip()
    if not secret:
        return None
    digest = hashlib.sha256(f"soundweave-token-crypto-v1:{secret}".encode("utf-8")).digest()
    key = base64.urlsafe_b64encode(digest)
    return Fernet(key)


def encrypt_secret(value: Optional[str]) -> Optional[str]:
    """Encrypt a secret at rest when SOUNDWEAVE_SECRET_KEY is configured."""
    if value is None:
        return None
    if value == "":
        return ""
    if value.startswith(ENC_PREFIX):
        return value
    fernet = _derive_fernet()
    if fernet is None:
        return value
    token = fernet.encrypt(value.encode("utf-8")).decode("ascii")
    return f"{ENC_PREFIX}{token}"


def decrypt_secret(value: Optional[str]) -> Optional[str]:
    """Decrypt an enc:v1: secret, passing legacy plaintext values through unchanged."""
    if value is None:
        return None
    if not value.startswith(ENC_PREFIX):
        return value
    fernet = _derive_fernet()
    if fernet is None:
        raise ValueError(
            "Stored Spotify token is encrypted, but SOUNDWEAVE_SECRET_KEY is not configured."
        )
    raw = value[len(ENC_PREFIX) :].encode("ascii")
    try:
        return fernet.decrypt(raw).decode("utf-8")
    except InvalidToken as exc:
        raise ValueError(
            "Unable to decrypt stored Spotify token. Check SOUNDWEAVE_SECRET_KEY or reconnect Spotify."
        ) from exc
